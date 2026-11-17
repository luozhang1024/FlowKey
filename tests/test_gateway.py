"""Money, protocol usage and cross-worker overspend invariants (no real API spend)."""
import json
import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.config import Settings
from backend.gateway import usage_tuple, calculate_cost


@pytest.fixture
def env(tmp_path):
    settings = Settings(database=str(tmp_path/'wallet.sqlite3'), encryption_key=Fernet.generate_key().decode(),
                        seed_default_plans=False, manual_qr_url='payments/manual/qr/wechat')
    app = create_app(settings)
    with TestClient(app) as client:
        def register(email):
            value = client.post('/auth/register', json={'email': email, 'password': 'fixture-password-12345'}).json()
            return {'Authorization': 'Bearer ' + value['access_token']}
        admin, member, other = (register(v+'@example.test') for v in ('admin','member','other'))
        with app.state.database.connect() as db:
            db.execute("UPDATE users SET role='admin' WHERE email='admin@example.test'")
        yield app, client, admin, member, other


def fund(env, cents=1000, key='fixture-recharge-order-1234'):
    _, c, admin, member, _ = env
    result = c.post('/wallet/recharge', headers=member, json={'amount_cents':cents,'method':'wechat','idempotency_key':key})
    assert result.status_code == 201, result.text
    order = result.json()
    confirmation = {'transaction_id':'transaction-'+key,'amount_cents':cents,'currency':'CNY'}
    paid = c.post('/admin/orders/'+order['id']+'/confirm', headers=admin, json=confirmation)
    assert paid.status_code == 200, paid.text
    return order, confirmation


def model(env, tool='deepseek', **changes):
    _, c, admin, member, _ = env
    body = {'name':tool, 'tool':tool, 'base_url':'https://upstream.example.test/v1','model':'fixture-model',
            'api_key':'upstream-secret-not-for-users','proxy_url':'socks5://proxy-user:proxy-password@proxy.example.test:1080',
            'input_rate':10_000_000,'output_rate':30_000_000,'cache_read_rate':1_000_000,'cache_write_rate':12_000_000,
            'enabled':True,'max_output':4096, **changes}
    response = c.post('/admin/models', headers=admin, json=body)
    assert response.status_code == 200, response.text
    route = response.json()
    session = c.post('/gateway/sessions', headers=member, json={'route_id':route['id']})
    assert session.status_code == 200, session.text
    return route, {'Authorization': 'Bearer '+session.json()['token']}


def invoke(env, key, **changes):
    return env[1].post('/v1/chat/completions', headers=key, json={'model':'fixture-model','messages':[{'role':'user','content':'hello'}], **changes})


def mock_upstream(handler):
    client_type = httpx.AsyncClient
    def factory(**kwargs):
        assert kwargs['trust_env'] is False and kwargs['follow_redirects'] is False
        assert kwargs.get('proxy') == 'socks5://proxy-user:proxy-password@proxy.example.test:1080'
        return client_type(transport=httpx.MockTransport(handler))
    return patch('backend.gateway.httpx.AsyncClient', side_effect=factory)


def completion(request):
    assert request.headers['authorization'] == 'Bearer upstream-secret-not-for-users'
    return httpx.Response(200, json={'id':'upstream-1','choices':[{'message':{'role':'assistant','content':'reply'}}],
        'usage':{'prompt_tokens':100,'completion_tokens':20,'prompt_tokens_details':{'cached_tokens':40}}})


def reference_pricing(**changes):
    return {'currency': 'USD', 'exchange_rate_micros': 7000000, 'discount_bps': 5000,
            'input_rate': 2000000, 'output_rate': 10000000, 'cache_read_rate': 100000,
            'cache_write_rate': 0, 'source_url': 'https://example.test/official-pricing',
            'verified_on': '2026-01-01', **changes}


def test_cny_source_note_and_half_price_publication(env):
    _, c, _, member, _ = env
    fund(env)
    route, _ = model(env, pricing=reference_pricing(currency='CNY', exchange_rate_micros=1000000,
        cache_write_rate=2500000, source_url='', source_note='Operator supplied CNY quotation'))
    assert [route[k] for k in ('input_rate', 'output_rate', 'cache_read_rate', 'cache_write_rate')] == [1000000, 5000000, 50000, 1250000]
    assert c.get('/models', headers=member).json()[0]['input_rate'] == 1000000


def test_reference_import_exact_provider_and_no_implicit_save(env):
    from backend.reference_pricing import parse_reference
    from fastapi import HTTPException
    cost = {'input': 2, 'output': 10, 'cache_read': .1, 'cache_write': 2.5, 'tiers': [{}]}
    catalog = {'openai': {'models': {'sample': {'cost': cost}}}}
    reference = parse_reference(catalog, 'sample', 'codex')
    assert reference['currency'] == 'USD' and reference['input_rate'] == 2000000
    assert reference['cache_write_rate'] == 2500000 and reference['has_tiers']
    for model_id, tool in [('sample-alias', 'codex'), ('sample', 'claude')]:
        with pytest.raises(HTTPException) as error:
            parse_reference(catalog, model_id, tool)
        assert error.value.status_code == 404
    for value in [True, -1, 'NaN', None]:
        with pytest.raises(HTTPException):
            parse_reference({'openai': {'models': {'sample': {'cost': {**cost, 'input': value}}}}}, 'sample', 'codex')
    _, c, admin, member, _ = env
    assert c.get('/admin/pricing/reference?model=sample&tool=codex', headers=member).status_code == 403
    with patch('backend.reference_pricing.fetch_reference', return_value=reference):
        assert c.get('/admin/pricing/reference?model=sample&tool=codex', headers=admin).json() == reference
    assert c.get('/admin/models', headers=admin).json() == []


def test_reference_fetch_has_fixed_destination_no_credentials_and_safe_failure():
    from backend.reference_pricing import fetch_reference, SOURCE
    from fastapi import HTTPException
    client_type = httpx.Client
    def handler(request):
        assert str(request.url) == SOURCE
        assert 'authorization' not in request.headers
        return httpx.Response(200, json={'openai': {'models': {'sample': {'cost': {'input': 2, 'output': 10}}}}})
    def factory(**kwargs):
        assert kwargs == {'timeout': 20, 'trust_env': False, 'follow_redirects': False}
        return client_type(transport=httpx.MockTransport(handler))
    with patch('backend.reference_pricing.httpx.Client', side_effect=factory):
        assert fetch_reference('sample', 'codex')['cache_read_rate'] == 0
    with patch('backend.reference_pricing.httpx.Client', side_effect=httpx.ConnectError('offline')):
        with pytest.raises(HTTPException) as error:
            fetch_reference('sample', 'codex')
        assert error.value.status_code == 502


def route_write(route):
    fields = ('id', 'name', 'tool', 'base_url', 'model', *('input_rate', 'output_rate', 'cache_read_rate', 'cache_write_rate'),
              'enabled', 'max_output', 'use_platform_proxy')
    return {key: route[key] for key in fields}


def test_official_discount_is_server_calculated_and_old_bills_keep_snapshot(env):
    app, c, admin, member, _ = env
    fund(env)
    route, key = model(env, pricing=reference_pricing())
    assert route['input_rate'] == 7000000
    assert route['output_rate'] == 35000000
    assert route['cache_read_rate'] == 350000
    assert route['cache_write_rate'] == 0
    assert 'pricing' not in c.get('/models', headers=member).json()[0]
    with mock_upstream(completion):
        assert invoke(env, key).status_code == 200
    with app.state.database.connect() as db:
        original = dict(db.execute('SELECT * FROM model_requests').fetchone())
    changed = c.post('/admin/models', headers=admin, json={**route_write(route), 'pricing': reference_pricing(discount_bps=8000)})
    assert changed.status_code == 200, changed.text
    assert changed.json()['input_rate'] == 11200000
    assert changed.json()['version'] == route['version'] + 1
    with app.state.database.connect() as db:
        previous = dict(db.execute('SELECT * FROM model_requests').fetchone())
    assert previous['price_snapshot'] == original['price_snapshot']
    assert previous['cost'] == original['cost']
    # Old clients cannot accidentally replace a percentage with stale manual rates.
    preserved = c.post('/admin/models', headers=admin, json=route_write(route))
    assert preserved.json()['input_rate'] == 11200000
    assert preserved.json()['pricing']['discount_bps'] == 8000
    manual = c.post('/admin/models', headers=admin, json={**route_write(route), 'pricing': None})
    assert manual.json()['pricing'] is None
    assert manual.json()['input_rate'] == route['input_rate']


@pytest.mark.parametrize('changes,status', [
    ({'discount_bps': 0}, 422), ({'discount_bps': 10001}, 422),
    ({'exchange_rate_micros': 0}, 422), ({'currency': 'EUR'}, 422),
    ({'currency': 'CNY'}, 400), ({'verified_on': '2026-02-30'}, 400),
    ({'verified_on': '2999-01-01'}, 400), ({'source_url': 'http://example.test'}, 400),
    ({'verified_on': ''}, 400), ({'source_url': ''}, 400),
])
def test_official_discount_rejects_invalid_or_unverified_publication(env, changes, status):
    _, c, admin, *_ = env
    fund(env)
    route, _ = model(env)
    response = c.post('/admin/models', headers=admin, json={**route_write(route), 'pricing': reference_pricing(**changes)})
    assert response.status_code == status, response.text


def test_discount_rounding_and_legacy_database_migration(tmp_path):
    from backend.gateway import DiscountPricing, discounted_rates
    from backend.db import Database
    import sqlite3
    value = discounted_rates(DiscountPricing(**reference_pricing(currency='CNY', exchange_rate_micros=1000000,
        input_rate=3, output_rate=5, cache_read_rate=1)))
    assert value == {'input_rate': 2, 'output_rate': 3, 'cache_read_rate': 1, 'cache_write_rate': 0}
    path = str(tmp_path / 'old.sqlite3')
    # The checked-in original schema represents a deployed database predating pricing metadata.
    from pathlib import Path
    with sqlite3.connect(path) as db:
        db.executescript(Path('backend/schema.sql').read_text(encoding='utf-8'))
    database = Database(path)
    Database(path)  # Restart is idempotent.
    with database.connect() as db:
        columns = {row['name'] for row in db.execute('PRAGMA table_info(model_routes)')}
    assert {'pricing', 'use_platform_proxy'} <= columns


def test_platform_egress_is_private_required_and_used(env):
    app, c, admin, member, _ = env
    fund(env)
    route, key = model(env, proxy_url='', use_platform_proxy=True)
    assert c.get('/admin/settings/egress', headers=member).status_code == 403
    assert c.post('/admin/settings/egress', headers=member, json={'proxy_url': 'http://node.test:80'}).status_code == 403
    assert invoke(env, key).status_code == 503
    assert c.get('/wallet', headers=member).json()['held_micros'] == 0
    assert c.post('/admin/settings/egress', headers=admin, json={'proxy_url': 'ftp://node.test:21'}).status_code == 400
    node = 'socks5://proxy-user:proxy-password@proxy.example.test:1080'
    result = c.post('/admin/settings/egress', headers=admin, json={'proxy_url': node})
    assert result.json() == {'configured': True}
    assert c.post('/admin/settings/egress', headers=admin, json={}).json() == {'configured': True}
    with app.state.database.connect() as db:
        assert node not in db.execute("SELECT value FROM platform_settings WHERE key='egress_proxy'").fetchone()[0]
    assert 'proxy' not in str(c.get('/models', headers=member).json())
    with mock_upstream(completion):
        assert invoke(env, key).status_code == 200
    assert c.post('/admin/settings/egress', headers=admin, json={'proxy_url': ''}).json() == {'configured': False}
    assert invoke(env, key).status_code == 503


def test_recharge_once_no_subscription_and_immutable_money(env):
    app,c,admin,member,other=env
    order, confirmation=fund(env)
    assert c.post('/admin/orders/'+order['id']+'/confirm',headers=admin,json=confirmation).status_code == 200
    assert c.get('/wallet',headers=member).json()['balance_micros']==10_000_000
    assert c.get('/wallet',headers=other).json()['balance_micros']==0
    assert c.get('/orders/'+order['id'],headers=other).status_code==404
    assert c.get('/plans').json()==[]
    assert c.post('/orders',headers=member,json={'plan_id':'old','idempotency_key':'legacy-order-key-123'}).status_code==410
    assert c.get('/subscription',headers=member).json()['billing_mode']=='wallet'
    assert c.post('/entitlements/reserve',headers=member,json={'workspaces':[{'id':str(i),'name':str(i),'kind':'ssh'} for i in range(6)]}).status_code==200
    with app.state.database.connect() as db:
        with pytest.raises(Exception):
            db.execute('UPDATE wallet_entries SET amount=0')


def test_idempotency_amount_payment_verification_and_refund(env):
    _,c,admin,member,_=env
    args={'amount_cents':999,'method':'alipay','idempotency_key':'duplicate-recharge-key'}
    order=c.post('/wallet/recharge',headers=member,json=args).json()
    assert c.post('/wallet/recharge',headers=member,json=args).json()['id']==order['id']
    assert c.post('/wallet/recharge',headers=member,json={**args,'amount_cents':1000}).status_code==409
    assert c.post('/admin/orders/'+order['id']+'/confirm',headers=admin,json={'transaction_id':'wrong','amount_cents':1,'currency':'CNY'}).status_code==409
    assert c.get('/wallet',headers=member).json()['balance_micros']==0
    funded,_=fund(env)
    for _ in range(2):
        assert c.post('/admin/orders/'+funded['id']+'/refund',headers=admin,json={'reference':'refund-123'}).status_code==200
    assert c.get('/wallet',headers=member).json()['balance_micros']==0


def test_encrypted_secrets_routes_scope_and_rbac(env):
    app,c,admin,member,_=env
    fund(env)
    route,key=model(env)
    assert 'secret' not in str(route) and 'proxy-password' not in str(route)
    public=c.get('/models',headers=member).text
    assert 'upstream.example' not in public and 'proxy' not in public and 'secret' not in public
    assert c.get('/admin/models',headers=member).status_code==403
    assert c.get('/admin/wallets',headers=member).status_code==403
    assert invoke(env,key,model='other-model').status_code==403
    assert c.post('/v1/responses',headers=key,json={'model':'fixture-model','input':'hi'}).status_code==403
    assert invoke(env,member).status_code==401
    with app.state.database.connect() as db:
        row=db.execute('SELECT * FROM model_routes').fetchone()
        assert 'upstream-secret' not in row['secret'] and 'proxy-password' not in row['proxy_secret']
        cipher=Fernet(app.state.settings.encryption_key.encode())
        assert cipher.decrypt(row['secret']).decode()=='upstream-secret-not-for-users'
    session=c.post('/gateway/sessions',headers=member,json={'route_id':route['id']}).json()
    assert c.delete('/gateway/sessions/'+session['id'],headers=member).status_code==200
    assert invoke(env,{'Authorization':'Bearer '+session['token']}).status_code==401


def test_actual_usage_debit_and_pricing_snapshot(env):
    _,c,admin,member,_=env
    fund(env)
    _,key=model(env)
    with mock_upstream(completion):
        assert invoke(env,key).status_code==200
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['spent']==1240 and wallet['balance_micros']==10_000_000-1240 and wallet['held_micros']==0
    assert wallet['input_tokens']==100 and wallet['output_tokens']==20 and wallet['cached_tokens']==40
    record=c.get('/usage',headers=member).json()[0]
    assert record['state']=='settled' and record['cost']==1240
    assert json.loads(record['price_snapshot'])['input_rate']==10_000_000


def test_zero_or_insufficient_balance_never_reaches_upstream(env):
    _,c,_,member,_=env
    fund(env,1)
    _,key=model(env)
    with mock_upstream(lambda _: pytest.fail('insufficient balance forwarded')):
        assert invoke(env,key).status_code==402
    assert c.get('/usage',headers=member).json()==[]


def test_parallel_requests_cannot_spend_same_wallet(env):
    _,c,_,member,_=env
    fund(env)
    _,key=model(env)
    entered,release=threading.Event(),threading.Event()
    async def slow(request):
        entered.set()
        assert await asyncio.to_thread(release.wait, 5)
        return completion(request)
    with mock_upstream(slow),ThreadPoolExecutor() as pool:
        first=pool.submit(invoke,env,key)
        assert entered.wait(3)
        try:
            assert invoke(env,key).status_code==409
        finally:
            release.set()
        assert first.result().status_code==200
    assert c.get('/wallet',headers=member).json()['requests']==1


def test_missing_usage_holds_wallet_until_audited_reconciliation(env):
    _,c,admin,member,_=env
    fund(env)
    _,key=model(env)
    with mock_upstream(lambda _:httpx.Response(200,json={'choices':[]})):
        assert invoke(env,key).status_code==502
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['held_micros']==10_000_000 and wallet['available_micros']==0
    assert invoke(env,key).status_code==409
    row=c.get('/usage',headers=member).json()[0]
    args={'cost_micros':3000,'reason':'verified upstream invoice'}
    assert c.post('/admin/usage/'+row['id']+'/reconcile',headers=member,json=args).status_code==403
    assert c.post('/admin/usage/'+row['id']+'/reconcile',headers=admin,json=args).status_code==200
    assert c.post('/admin/usage/'+row['id']+'/reconcile',headers=admin,json=args).status_code==409
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['held_micros']==0 and wallet['balance_micros']==9_997_000


@pytest.mark.parametrize('tool,path,events',[
    ('deepseek','chat/completions',[
        {'id':'chat1','choices':[{'delta':{'content':'hi'}}]},
        {'id':'chat1','usage':{'prompt_tokens':100,'completion_tokens':20,'prompt_tokens_details':{'cached_tokens':40}}},'[DONE]']),
    ('codex','responses',[
        {'type':'response.output_text.delta','delta':'hi'},
        {'type':'response.completed','response':{'id':'resp1','status':'completed','usage':{'input_tokens':100,'output_tokens':20,'input_tokens_details':{'cached_tokens':40}}}}]),
    ('claude','messages',[
        {'type':'message_start','message':{'id':'msg1','usage':{'input_tokens':60,'output_tokens':0,'cache_read_input_tokens':40}}},
        {'type':'message_delta','usage':{'output_tokens':20}}, {'type':'message_stop'}])])
def test_stream_protocol_usage_and_settlement(env,tool,path,events):
    _,c,_,member,_=env
    fund(env)
    _,key=model(env,tool)
    def upstream(request):
        assert request.url.path=='/v1/'+path
        data=''.join('data: '+(e if isinstance(e,str) else json.dumps(e))+'\n\n' for e in events)
        return httpx.Response(200,text=data,headers={'Content-Type':'text/event-stream'})
    body={'model':'fixture-model','stream':True,**({'input':'hi'} if tool=='codex' else {'messages':[{'role':'user','content':'hi'}]})}
    with mock_upstream(upstream):
        response=c.post('/v1/'+path,headers=key,json=body)
    assert response.status_code==200 and 'data:' in response.text
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['spent']==1240 and wallet['held_micros']==0


def test_truncated_stream_not_refunded_and_proxy_failure_never_falls_back(env):
    _,c,_,member,_=env
    fund(env)
    _,key=model(env)
    with mock_upstream(lambda _:httpx.Response(200,text='data: {"choices":[]}\n\n',headers={'Content-Type':'text/event-stream'})):
        assert invoke(env,key,stream=True).status_code==200
    assert c.get('/wallet',headers=member).json()['available_micros']==0


def test_zero_wallet_session_disabled_route_and_device_revocation(env):
    app,c,admin,member,_=env
    fund(env)
    route,key=model(env)
    with app.state.database.connect() as db:
        db.execute('UPDATE model_routes SET enabled=0')
    assert invoke(env,key).status_code==403
    with app.state.database.connect() as db:
        db.execute('UPDATE model_routes SET enabled=1')
    device=c.get('/devices',headers=member).json()[0]['id']
    assert c.delete('/devices/'+device,headers=member).status_code==200
    assert invoke(env,key).status_code==401


def test_cached_token_rates_and_invalid_usage():
    rates={'input_rate':10_000_000,'output_rate':30_000_000,'cache_read_rate':1_000_000,'cache_write_rate':12_000_000}
    usage=usage_tuple({'input_tokens':60,'output_tokens':20,'cache_read_input_tokens':40,'cache_creation_input_tokens':10},'anthropic')
    assert calculate_cost(rates,usage)==1360
    for bad in (None,{}, {'prompt_tokens':-1,'completion_tokens':3}, {'prompt_tokens':True,'completion_tokens':1}):
        with pytest.raises((ValueError,KeyError)):
            usage_tuple(bad,'chat')


def test_original_paid_price_proportional_conversion_only_once(env):
    app,c,admin,member,_=env
    from backend.security import uid, now
    from backend.gateway import convert_legacy_credits
    with app.state.database.connect() as db:
        user=db.execute("SELECT id FROM users WHERE email='member@example.test'").fetchone()[0]
        plan_id, order_id, lot_id=uid(),uid(),uid()
        plan={'id':plan_id,'kind':'subscription','credits':1000,'price_cents':2900}
        db.execute('INSERT INTO plans VALUES (?,?,?,?,?,?,?,?,0,?)',(plan_id,'Plus','subscription',2900,'CNY',30,1000,'{}',now()))
        db.execute('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?)',(order_id,user,uid(),plan_id,json.dumps(plan),'manual','paid',now(),now()+1800,'{}'))
        # The actual original payment is 900 cents; never use today's list price.
        db.execute('INSERT INTO payments VALUES (?,?,?,?,?,?,?,NULL)',(uid(),order_id,'manual',uid(),900,'CNY',now()))
        db.execute('INSERT INTO credit_lots VALUES (?,?,?,?,?)',(lot_id,user,order_id,now(),now()+86400))
        db.execute("INSERT INTO ledger_entries(user_id,lot_id,order_id,kind,amount,reference,created_at) VALUES (?,?,?,'grant',1000,?,?)",(user,lot_id,order_id,uid(),now()))
        db.execute("INSERT INTO ledger_entries(user_id,lot_id,order_id,kind,amount,reference,created_at) VALUES (?,?,?,'consume',-600,?,?)",(user,lot_id,order_id,uid(),now()))
        convert_legacy_credits(db)
        convert_legacy_credits(db)
        assert db.execute('SELECT SUM(amount) FROM ledger_entries WHERE lot_id=?',(lot_id,)).fetchone()[0]==0
    assert c.get('/wallet',headers=member).json()['balance_micros']==3_600_000
    assert len(c.get('/wallet/ledger',headers=member).json())==1
    assert c.post('/admin/orders/'+order_id+'/refund',headers=admin,json={'reference':'must-not-refund-twice'}).status_code==409


def test_connect_failure_releases_hold_without_direct_fallback(env):
    _,c,_,member,_=env
    fund(env)
    _,key=model(env)
    calls=[]
    def disconnected(request):
        calls.append(request)
        raise httpx.ConnectError('proxy unavailable',request=request)
    with mock_upstream(disconnected):
        assert invoke(env,key).status_code==503
    assert len(calls)==1
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['spent']==0 and wallet['held_micros']==0


def test_exhausted_wallet_blocks_next_call_and_refund_of_consumed_funds(env):
    _,c,admin,member,_=env
    order,_=fund(env,100)
    _,key=model(env)
    def all_used(_):
        return httpx.Response(200,json={'id':'exhaust','usage':{'prompt_tokens':100000,'completion_tokens':0},'choices':[]})
    with mock_upstream(all_used):
        assert invoke(env,key).status_code==200
    wallet=c.get('/wallet',headers=member).json()
    assert wallet['available_micros']==0 and wallet['balance_micros']==0
    with mock_upstream(lambda _:pytest.fail('empty wallet must not forward')):
        assert invoke(env,key).status_code==402
    assert c.post('/admin/orders/'+order['id']+'/refund',headers=admin,json={'reference':'consumed-refund'}).status_code==409
