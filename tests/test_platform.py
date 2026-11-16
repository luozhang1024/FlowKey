"""Account and payment invariants, tested against a real on-disk SQLite database."""
import hashlib
import hmac
import json
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app, grant_order
from backend.config import Settings
from backend.security import now, totp

TOTP_SECRET = 'JBSWY3DPEHPK3PXP'


@pytest.fixture
def platform(tmp_path):
    settings = Settings(database=str(tmp_path / 'platform.sqlite3'), billing_mode='legacy', local_auth=True, seed_default_plans=False,
                        admin_totp_secret=TOTP_SECRET, admin_mfa_required=True, sandbox_secret='test-only-sandbox-secret',
                        manual_qr_url='https://example.invalid/qr.png')
    app = create_app(settings)
    with TestClient(app) as client:
        def register(email):
            result = client.post('/auth/register', json={'email': email, 'password': 'test-password-1234'})
            assert result.status_code == 201, result.text
            return result.json()
        admin_tokens = register('admin@example.test')
        user_tokens = register('user@example.test')
        other_tokens = register('other@example.test')
        with app.state.database.connect() as db:
            db.execute("UPDATE users SET role='admin' WHERE email='admin@example.test'")
        yield app, client, settings, admin_tokens, user_tokens, other_tokens


def auth(tokens, admin=False):
    headers = {'Authorization': 'Bearer ' + tokens['access_token']}
    if admin:
        headers['X-Admin-TOTP'] = totp(TOTP_SECRET)
    return headers


def publish(platform, kind='subscription', name='Plus', price=2900):
    _, client, _, admin, *_ = platform
    headers = auth(admin, True)
    response = client.post('/admin/plans', headers=headers, json={
        'name': name, 'kind': kind, 'price_cents': price, 'duration_days': 30, 'credits': 1000,
        'entitlements': {'workspaces': 1, 'prompt_groups': 3, 'tools': ['codex']},
    })
    assert response.status_code == 201, response.text
    plan = response.json()
    assert plan['id'] not in {p['id'] for p in client.get('/plans').json()}
    assert client.post(f"/admin/plans/{plan['id']}/publish", headers=headers, json={'published': True}).status_code == 200
    return plan


def order(platform, plan, channel='manual', key='order-key-123456789', tokens=None, intent='purchase'):
    _, client, _, _, user, _ = platform
    response = client.post('/orders', headers=auth(tokens or user), json={
        'plan_id': plan['id'], 'channel': channel, 'idempotency_key': key, 'intent': intent,
    })
    assert response.status_code == 201, response.text
    return response.json()


def confirm(platform, purchase, transaction='bank-transaction-1', amount=2900):
    _, client, _, admin, *_ = platform
    return client.post(f"/admin/orders/{purchase['id']}/confirm", headers=auth(admin, True),
                       json={'transaction_id': transaction, 'amount_cents': amount, 'currency': 'CNY'})


def sandbox_notify(platform, purchase, **overrides):
    _, client, settings, *_ = platform
    body = json.dumps({'merchant': 'edge-sandbox', 'timestamp': now(), 'order_id': purchase['id'],
                       'transaction_id': 'sandbox-transaction', 'amount_cents': 2900,
                       'currency': 'CNY', 'status': 'success', **overrides}).encode()
    signature = hmac.new(settings.sandbox_secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post('/payments/sandbox/notify', content=body,
                       headers={'X-Payment-Signature': signature, 'Content-Type': 'application/json'})


def test_login_refresh_replay_and_device_revocation(platform):
    _, client, _, _, user, _ = platform
    assert client.get('/me', headers=auth(user)).status_code == 200
    new = client.post('/auth/refresh', json={'refresh_token': user['refresh_token']}).json()
    assert client.get('/me', headers=auth(user)).status_code == 401
    assert client.get('/me', headers=auth(new)).status_code == 200
    # Replay of a rotated refresh token revokes the session family, including the new token.
    assert client.post('/auth/refresh', json={'refresh_token': user['refresh_token']}).status_code == 401
    assert client.get('/me', headers=auth(new)).status_code == 401
    relogin = client.post('/auth/login', json={'email': 'user@example.test', 'password': 'test-password-1234'}).json()
    assert client.delete('/devices/' + relogin['device_id'], headers=auth(relogin)).status_code == 200
    assert client.post('/auth/refresh', json={'refresh_token': relogin['refresh_token']}).status_code == 401


def test_rbac_mfa_ownership_and_device_cap(platform):
    app, client, _, admin, user, other = platform
    assert client.get('/admin/orders', headers=auth(user, True)).status_code == 403
    assert client.get('/admin/orders', headers=auth(admin)).status_code == 200
    purchase = order(platform, publish(platform))
    assert client.get('/orders/' + purchase['id'], headers=auth(other)).status_code == 404
    assert client.post('/admin/orders/' + purchase['id'] + '/confirm', headers=auth(user, True),
                       json={'transaction_id': 'bad', 'amount_cents': 2900}).status_code == 403
    assert client.delete('/devices/' + user['device_id'], headers=auth(other)).status_code == 200
    assert client.get('/me', headers=auth(user)).status_code == 200
    app.state.settings.max_devices = 1
    assert client.post('/auth/login', json={'email': 'user@example.test', 'password': 'test-password-1234'}).status_code == 409


def test_manual_purchase_atomic_idempotent_and_immutable(platform):
    app, client, _, admin, user, _ = platform
    plan = publish(platform)
    purchase = order(platform, plan)
    assert order(platform, plan)['id'] == purchase['id']
    assert client.post('/orders', headers=auth(user), json={
        'plan_id': plan['id'], 'idempotency_key': 'injected-price-key', 'price_cents': 1,
    }).status_code == 422
    assert confirm(platform, purchase, amount=1).status_code == 409
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 0
    assert confirm(platform, purchase).json()['status'] == 'paid'
    assert confirm(platform, purchase).json()['status'] == 'paid'
    assert confirm(platform, purchase, transaction='another').status_code == 409
    summary = client.get('/subscription', headers=auth(user)).json()
    assert summary['balance'] == 1000
    assert summary['subscription']['entitlements']['workspaces'] == 1
    assert summary['gateway_available'] is False
    assert len(client.get('/ledger', headers=auth(user)).json()) == 1
    assert client.get('/ledger', headers=auth(user)).headers['Cache-Control'] == 'no-store'
    with pytest.raises(Exception, match='append only'):
        with app.state.database.connect() as db:
            db.execute('DELETE FROM ledger_entries')
    with pytest.raises(Exception, match='snapshot is immutable'):
        with app.state.database.connect() as db:
            db.execute("UPDATE orders SET snapshot='{}'")
    with pytest.raises(Exception, match='new plan version'):
        with app.state.database.connect() as db:
            db.execute('UPDATE plans SET price_cents=1')
    assert client.post(f"/admin/plans/{plan['id']}/publish", headers=auth(admin, True), json={'published': False}).status_code == 200
    assert client.get('/orders/' + purchase['id'], headers=auth(user)).json()['snapshot']['price_cents'] == 2900


def test_sandbox_signature_amount_and_duplicate_notifications(platform):
    _, client, _, _, user, _ = platform
    purchase = order(platform, publish(platform), channel='sandbox')
    assert client.post('/payments/sandbox/notify', content=b'{}', headers={'X-Payment-Signature': 'wrong'}).status_code == 401
    for overrides in ({'amount_cents': 1}, {'currency': 'USD'}):
        assert sandbox_notify(platform, purchase, **overrides).status_code == 409
    assert sandbox_notify(platform, purchase, merchant='other').status_code == 400
    assert sandbox_notify(platform, purchase, status='pending').status_code == 400
    assert sandbox_notify(platform, purchase, timestamp=now() - 1000).status_code == 400
    assert sandbox_notify(platform, purchase).status_code == 200
    assert sandbox_notify(platform, purchase).status_code == 200
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 1000
    assert confirm(platform, purchase).status_code == 404


def test_cancelled_and_late_payments_enter_review(platform):
    app, client, _, admin, user, _ = platform
    purchase = order(platform, publish(platform), channel='sandbox')
    client.post('/orders/' + purchase['id'] + '/cancel', headers=auth(user))
    assert sandbox_notify(platform, purchase).status_code == 200
    assert client.get('/orders/' + purchase['id'], headers=auth(user)).json()['status'] == 'manual_review'
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 0
    result = client.post('/admin/orders/' + purchase['id'] + '/retry-grant', headers=auth(admin, True))
    assert result.json()['status'] == 'paid'
    second = order(platform, purchase['snapshot'], channel='sandbox', key='second-order-123456', intent='renewal')
    with app.state.database.connect() as db:
        db.execute('UPDATE orders SET expires_at=? WHERE id=?', (now() - 1, second['id']))
    assert sandbox_notify(platform, second, transaction_id='late-payment').status_code == 200
    assert client.get('/orders/' + second['id'], headers=auth(user)).json()['status'] == 'manual_review'


def test_grant_failure_recovers_on_restart(platform):
    app, client, settings, _, user, _ = platform
    purchase = order(platform, publish(platform), channel='sandbox')
    with patch('backend.app.grant_order', side_effect=RuntimeError('simulate disk/worker failure')):
        with pytest.raises(RuntimeError):
            sandbox_notify(platform, purchase)
    with app.state.database.connect() as db:
        assert db.execute('SELECT status FROM orders').fetchone()[0] == 'paid_pending_grant'
        assert db.execute('SELECT COUNT(*) FROM ledger_entries').fetchone()[0] == 0
    restarted = create_app(settings)
    with TestClient(restarted) as second_client:
        assert second_client.get('/subscription', headers=auth(user)).json()['balance'] == 1000
        assert second_client.get('/orders/' + purchase['id'], headers=auth(user)).json()['status'] == 'paid'
    # Transaction rollback covers subscription, lot, ledger, and paid state together.
    next_purchase = order(platform, purchase['snapshot'], channel='sandbox', key='recovery-order-key-2', intent='renewal')
    with patch('backend.app.grant_order', side_effect=RuntimeError()):
        with pytest.raises(RuntimeError):
            sandbox_notify(platform, next_purchase, transaction_id='second-tx')
    with pytest.raises(RuntimeError):
        with app.state.database.connect() as db:
            grant_order(db, next_purchase['id'])
            raise RuntimeError('crash before commit')
    with app.state.database.connect() as db:
        assert db.execute('SELECT COUNT(*) FROM ledger_entries').fetchone()[0] == 1


def test_concurrent_grants_and_transaction_uniqueness(platform):
    app, client, _, _, user, other = platform
    plan = publish(platform)
    purchase = order(platform, plan, channel='sandbox')
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: sandbox_notify(platform, purchase), range(4)))
    assert all(r.status_code == 200 for r in responses)
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 1000
    other_purchase = order(platform, plan, channel='sandbox', tokens=other)
    assert sandbox_notify(platform, other_purchase).status_code == 409


def test_workspace_limit_renewal_and_refund(platform):
    _, client, _, admin, user, _ = platform
    plan = publish(platform)
    purchase = order(platform, plan)
    confirm(platform, purchase)
    expiry = client.get('/subscription', headers=auth(user)).json()['subscription']['expires_at']
    for identity, expected in [('board-1', 200), ('board-1', 200), ('board-2', 403)]:
        result = client.post('/workspaces', headers=auth(user), json={'id': identity, 'name': 'Board', 'kind': 'ssh'})
        assert result.status_code == expected
    assert client.post('/orders', headers=auth(user), json={'plan_id': plan['id'], 'idempotency_key':'duplicate-purchase-key'}).status_code == 409
    renewal = order(platform, plan, key='renewal-order-key-1', intent='renewal')
    confirm(platform, renewal, transaction='renewal-payment')
    assert client.get('/subscription', headers=auth(user)).json()['subscription']['expires_at'] == expiry + 30 * 86400
    # Refunding an ancestor while a renewal depends on it is not allowed.
    assert client.post('/admin/orders/' + purchase['id'] + '/refund', headers=auth(admin, True), json={'reference': 'refund-parent'}).status_code == 409
    for _ in range(2):
        assert client.post('/admin/orders/' + renewal['id'] + '/refund', headers=auth(admin, True), json={'reference': 'refund-renewal'}).status_code == 200
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 1000
    assert client.post('/admin/orders/' + purchase['id'] + '/refund', headers=auth(admin, True), json={'reference': 'refund-parent'}).status_code == 200
    summary = client.get('/subscription', headers=auth(user)).json()
    assert summary['balance'] == 0 and summary['subscription'] is None
    # Existing environments are retained even after entitlement expiry/revocation.
    assert len(client.get('/workspaces', headers=auth(user)).json()) == 1


def test_credit_pack_expiry_and_consumed_refund_guard(platform):
    app, client, _, admin, user, _ = platform
    plan = publish(platform)
    pack = publish(platform, kind='credits', name='Credits')
    assert client.post('/orders', headers=auth(user), json={'plan_id': pack['id'], 'idempotency_key': 'pack-before-subscription'}).status_code == 409
    first = order(platform, plan)
    confirm(platform, first)
    purchase = order(platform, pack, key='pack-purchase-key')
    confirm(platform, purchase, transaction='pack-tx')
    assert client.get('/subscription', headers=auth(user)).json()['subscription']['name'] == 'Plus'
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 2000
    with app.state.database.connect() as db:
        lot = db.execute('SELECT * FROM credit_lots WHERE order_id=?', (purchase['id'],)).fetchone()
        db.execute("INSERT INTO ledger_entries(user_id,lot_id,order_id,kind,amount,reference,created_at) VALUES (?,?,?,'settle',-10,'test-use',?)",
                   (lot['user_id'], lot['id'], purchase['id'], now()))
        db.execute('UPDATE credit_lots SET expires_at=? WHERE order_id=?', (now() - 1, first['id']))
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 990
    assert client.post('/admin/orders/' + purchase['id'] + '/refund', headers=auth(admin, True), json={'reference': 'refund-used'}).status_code == 409


def test_local_auth_disabled_and_request_bounds(platform):
    app, client, _, _, user, _ = platform
    app.state.settings.local_auth = False
    assert client.post('/auth/register', json={'email': 'new@example.test', 'password': 'test-password-1234'}).status_code == 403
    assert client.post('/auth/login', json={'email': 'user@example.test', 'password': 'test-password-1234'}).status_code == 403
    assert client.post('/payments/sandbox/notify', content=b'x' * 65537).status_code == 413
    assert client.get('/subscription', headers=auth(user)).status_code == 200


def test_oidc_device_flow_issuer_signature_and_single_use(platform):
    app, client, settings, *_ = platform
    settings.oidc_issuer = 'https://identity.example.test'
    settings.oidc_client_id = 'edge-client'
    metadata = {'issuer': settings.oidc_issuer, 'device_authorization_endpoint': settings.oidc_issuer + '/device',
                'token_endpoint': settings.oidc_issuer + '/token', 'jwks_uri': settings.oidc_issuer + '/keys'}
    def response(data):
        return __import__('httpx').Response(200, json=data, request=__import__('httpx').Request('GET', 'https://identity.example.test'))
    with patch('backend.app.httpx.get', return_value=response(metadata)), patch('backend.app.httpx.post', return_value=response({
        'device_code': 'private-device-code', 'user_code': 'ABCD-EFGH', 'verification_uri': 'https://identity.example.test/activate', 'expires_in': 300,
    })):
        result = client.post('/auth/oidc/start', json={'device_name': 'OIDC device'})
    assert result.status_code == 200, result.text
    ticket = result.json()['ticket']
    assert 'device_code' not in result.json()
    assert client.post('/auth/oidc/poll', json={'ticket': ticket}).json()['pending'] is True
    from cryptography.hazmat.primitives.asymmetric import rsa
    import jwt
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    claims = {'iss': settings.oidc_issuer, 'aud': settings.oidc_client_id, 'sub': 'user-subject', 'iat': now(), 'exp': now() + 300, 'email': 'oidc@example.test'}
    signed = jwt.encode(claims, key, algorithm='RS256')
    with app.state.database.connect() as db:
        db.execute('UPDATE oidc_logins SET next_poll=0')
    with patch('backend.app.httpx.get', return_value=response(metadata)), patch('backend.app.httpx.post', return_value=response({'id_token': signed})), patch('backend.app.jwt.PyJWKClient.get_signing_key_from_jwt') as signing:
        signing.return_value.key = key.public_key()
        tokens = client.post('/auth/oidc/poll', json={'ticket': ticket})
    assert tokens.status_code == 200, tokens.text
    assert client.get('/me', headers=auth(tokens.json())).json()['email'] == 'oidc@example.test'
    assert client.post('/auth/oidc/poll', json={'ticket': ticket}).status_code == 401


def test_rate_limit(platform):
    _, client, *_ = platform
    codes = [client.post('/auth/login', json={'email': 'none@example.test', 'password': 'test-password-1234'}).status_code for _ in range(11)]
    assert codes[:10] == [401] * 10
    assert codes[-1] == 429


def test_device_binding_is_reused_after_reauthentication(platform):
    _, client, _, _, user, _ = platform
    body = {'email': 'user@example.test', 'password': 'test-password-1234',
            'device_key': 'public-installation-identifier'}
    first = client.post('/auth/login', json=body).json()
    second = client.post('/auth/login', json=body).json()
    assert first['device_id'] == second['device_id']
    assert client.get('/me', headers=auth(first)).status_code == 401
    assert client.get('/me', headers=auth(second)).status_code == 200
    assert len(client.get('/devices', headers=auth(second)).json()) == 2
    client.post('/auth/logout', headers=auth(second))
    third = client.post('/auth/login', json=body).json()
    assert third['device_id'] == second['device_id']
    assert client.get('/me', headers=auth(third)).status_code == 200


def test_sqlite_online_backup_and_reopen(platform, tmp_path):
    import sqlite3
    _, client, settings, _, user, _ = platform
    confirm(platform, order(platform, publish(platform)))
    destination = tmp_path / 'backup.sqlite3'
    with sqlite3.connect(settings.database) as source, sqlite3.connect(destination) as backup:
        source.backup(backup)
        assert backup.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
        assert backup.execute('SELECT SUM(amount) FROM ledger_entries').fetchone()[0] == 1000
    restored = create_app(Settings(database=str(destination), billing_mode='legacy'))
    with TestClient(restored) as restored_client:
        assert restored_client.get('/subscription', headers=auth(user)).json()['balance'] == 1000


def test_default_tiers_can_be_purchased_and_are_not_reset(tmp_path):
    settings = Settings(database=str(tmp_path / 'defaults.sqlite3'), billing_mode='legacy', local_auth=True,
                        manual_qr_url='https://example.test/qr.png')
    app = create_app(settings)
    with TestClient(app) as client:
        plans = client.get('/plans').json()
        assert {p['name']: p['price_cents'] for p in plans} == {'Plus': 2900, 'Pro': 9900, 'Max': 29900}
        assert [p['credits'] for p in plans] == [100000, 500000, 2000000]
        assert [p['entitlements']['workspaces'] for p in plans] == [3, 10, 30]
        for index, plan in enumerate(plans):
            tokens = client.post('/auth/register', json={'email': f'tier{index}@example.test', 'password': 'test-password-1234'}).json()
            result = client.post('/orders', headers=auth(tokens), json={'plan_id': plan['id'], 'idempotency_key': 'default-tier-order-key'})
            assert result.status_code == 201
            assert result.json()['snapshot']['price_cents'] == plan['price_cents']
    with app.state.database.connect() as db:
        db.execute("UPDATE plans SET published=0 WHERE name='Pro'")
    with TestClient(create_app(settings)) as restarted:
        assert {p['name'] for p in restarted.get('/plans').json()} == {'Plus', 'Max'}


def test_publishing_price_adjustment_replaces_saleable_tier(platform):
    app, client, _, admin, user, _ = platform
    original = publish(platform)
    purchase = order(platform, original)
    replacement = publish(platform, name='Plus', price=3900)
    assert [p['id'] for p in client.get('/plans').json()] == [replacement['id']]
    assert client.get('/orders/' + purchase['id'], headers=auth(user)).json()['snapshot']['price_cents'] == 2900
    confirm(platform, purchase)
    assert client.get('/subscription', headers=auth(user)).json()['balance'] == 1000


def test_web_payment_settings_authorized_persistent_and_used_for_checkout(platform):
    app, client, settings, admin, user, _ = platform
    payload = {'manual_qr_url': 'https://example.test/new-qr.png', 'alipay_qr_url': 'payments/manual/qr/alipay', 'manual_instructions': '请核对订单金额'}
    assert client.post('/admin/settings/payment', headers=auth(user, True), json=payload).status_code == 403
    assert client.post('/admin/settings/payment', headers=auth(admin), json=payload).status_code == 403
    assert client.post('/admin/settings/payment', headers=auth(admin, True), json={**payload, 'manual_qr_url': 'http://example.test/qr'}).status_code == 400
    result = client.post('/admin/settings/payment', headers=auth(admin, True), json=payload)
    assert result.status_code == 200
    assert client.get('/admin/settings/payment', headers=auth(admin, True)).json() == payload
    purchase = order(platform, publish(platform))
    assert purchase['checkout']['qr_url'] == payload['manual_qr_url']
    assert purchase['checkout']['instructions'] == payload['manual_instructions']
    with TestClient(create_app(settings)) as restarted:
        assert restarted.get('/admin/settings/payment', headers=auth(admin, True)).json() == payload


def test_admin_reads_auto_load_and_optional_mfa_controls_writes(platform):
    app, client, settings, admin, user, _ = platform
    paths = ['/admin/overview', '/admin/plans', '/admin/orders', '/admin/users', '/admin/audit', '/admin/settings/payment']
    for path in paths:
        assert client.get(path).status_code == 401
        assert client.get(path, headers=auth(user)).status_code == 403
        assert client.get(path, headers=auth(admin)).status_code == 200
    members = client.get('/admin/users', headers=auth(admin)).json()
    assert len(members) == 3
    assert all(set(m) == {'id', 'email', 'role', 'created_at', 'workspaces', 'subscription'} for m in members)
    payload = {'manual_qr_url': 'payments/manual/qr/wechat', 'alipay_qr_url': 'payments/manual/qr/alipay', 'manual_instructions': '请核对到账'}
    assert client.post('/admin/settings/payment', headers=auth(admin), json=payload).status_code == 403
    settings.admin_mfa_required = False
    assert client.get('/admin/overview', headers=auth(admin)).json()['admin_mfa_required'] is False
    assert client.post('/admin/settings/payment', headers=auth(user), json=payload).status_code == 403
    assert client.post('/admin/settings/payment', headers=auth(admin), json=payload).status_code == 200
    assert client.get('/admin/audit', headers=auth(admin)).json()[0]['action'] == 'payment.settings.update'


def test_bundled_qr_files_and_alipay_checkout(platform):
    _, client, _, admin, user, _ = platform
    for method in ('wechat', 'alipay'):
        response = client.get('/payments/manual/qr/' + method)
        assert response.status_code == 200
        assert response.headers['content-type'] == 'image/png'
        assert response.content.startswith(b'\x89PNG\r\n\x1a\n')
    assert client.get('/payments/manual/qr/unknown').status_code == 422
    plan = publish(platform)
    body = {'plan_id': plan['id'], 'idempotency_key': 'alipay-checkout-unique-key', 'manual_method': 'alipay'}
    result = client.post('/orders', headers=auth(user), json=body)
    assert result.status_code == 201
    assert result.json()['checkout']['qr_url'] == 'payments/manual/qr/alipay'
    assert result.json()['checkout']['method'] == 'alipay'
    assert client.post('/orders', headers=auth(user), json=body).json()['id'] == result.json()['id']
    assert client.post('/orders', headers=auth(user), json={**body, 'manual_method': 'wechat'}).status_code == 409


def test_admin_user_detail_has_orders_devices_and_no_credentials(platform):
    app, client, _, admin, user, _ = platform
    user_id = client.get('/me', headers=auth(user)).json()['id']
    plan = publish(platform)
    purchase = order(platform, plan)
    assert confirm(platform, purchase).status_code == 200
    path = '/admin/users/' + user_id
    assert client.get(path).status_code == 401
    assert client.get(path, headers=auth(user)).status_code == 403
    assert client.get('/admin/users/unknown', headers=auth(admin)).status_code == 404
    result = client.get(path, headers=auth(admin)).json()
    assert set(result['user']) == {'id', 'email', 'role', 'created_at'}
    assert result['user']['email'] == 'user@example.test'
    assert result['subscription']['name'] == 'Plus'
    assert result['balance'] == 1000
    assert result['orders'][0]['id'] == purchase['id']
    assert result['orders'][0]['status'] == 'paid'
    assert len(result['devices']) == 1
    assert set(result['devices'][0]) == {'id', 'name', 'created_at', 'revoked_at'}
    serialized = json.dumps(result)
    for secret in ('password', 'access_hash', 'refresh_hash', 'client_key', user['access_token']):
        assert secret not in serialized


def test_atomic_resource_limits_release_and_cross_device_race(platform):
    app, client, _, _, user, other = platform
    plan = publish(platform)
    confirm(platform, order(platform, plan))
    def reserve(workspaces=None, prompts=None, tokens=user):
        return client.post('/entitlements/reserve', headers=auth(tokens), json={'workspaces': workspaces or [], 'prompt_groups': prompts or []})
    local = {'id':'install-a:windows','name':'Windows','kind':'local'}
    assert reserve([local]).status_code == 200
    assert reserve([local]).json()['workspaces'] == []
    remote = {'id':'install-a:ssh','name':'Board','kind':'ssh'}
    assert reserve([remote]).status_code == 403
    assert reserve(prompts=[{'id':str(i),'name':'Prompt'} for i in range(4)]).status_code == 403
    assert client.get('/prompt-groups',headers=auth(user)).json() == []
    assert reserve(prompts=[{'id':str(i),'name':'Prompt'} for i in range(2)]).status_code == 200
    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(lambda id: reserve(prompts=[{'id':id,'name':'Concurrent'}]).status_code, ['install-a:third','install-b:third']))
    assert sorted(codes) == [200,403]
    assert client.get('/subscription',headers=auth(user)).json()['usage'] == {'workspaces':1,'prompt_groups':3}
    # Other accounts cannot free this account's occupied quota.
    client.delete('/prompt-groups/0',headers=auth(other))
    assert len(client.get('/prompt-groups',headers=auth(user)).json()) == 3
    client.delete('/prompt-groups/0',headers=auth(user))
    assert reserve(prompts=[{'id':'replacement','name':'Replacement'}]).status_code == 200
    assert reserve([remote],prompts=[{'id':'atomic-failure','name':'No partial write'}]).status_code == 403
    assert 'atomic-failure' not in {p['id'] for p in client.get('/prompt-groups',headers=auth(user)).json()}
    with app.state.database.connect() as db:
        db.execute('UPDATE subscriptions SET expires_at=?',(now()-1,))
    assert reserve(prompts=[{'id':'expired','name':'Denied'}]).status_code == 403
    assert len(client.get('/prompt-groups',headers=auth(user)).json()) == 3


def test_active_plan_duplicate_purchase_requires_explicit_renewal(platform):
    _, client, _, _, user, _ = platform
    plan=publish(platform)
    body={'plan_id':plan['id'],'idempotency_key':'explicit-renewal-purchase'}
    assert client.post('/orders',headers=auth(user),json={**body,'intent':'renewal'}).status_code == 409
    purchase=order(platform,plan)
    confirm(platform,purchase)
    before=client.get('/subscription',headers=auth(user)).json()
    assert client.post('/orders',headers=auth(user),json=body).status_code == 409
    renewal=client.post('/orders',headers=auth(user),json={**body,'intent':'renewal'})
    assert renewal.status_code == 201
    assert renewal.json()['checkout']['intent'] == 'renewal'
    assert client.post('/orders',headers=auth(user),json=body).status_code == 409
    assert confirm(platform,renewal.json(),transaction='explicit-renewal-tx').status_code == 200
    after=client.get('/subscription',headers=auth(user)).json()
    assert after['subscription']['expires_at'] == before['subscription']['expires_at'] + 30*86400
    assert after['subscription']['entitlements'] == before['subscription']['entitlements']
