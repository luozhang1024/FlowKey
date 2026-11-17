"""Stage A account, order and entitlement API. Run with uvicorn backend.app:app."""
import json
import secrets
import sqlite3
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Literal

import httpx
import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from .config import Settings
from .db import Database
from .default_plans import seed_plans
from .payments import ManualPayment, SandboxPayment, verify_sandbox
from .security import digest, hash_password, now, uid, verify_password, verify_totp
from .gateway import grant_wallet, install_gateway, wallet_balance, convert_legacy_credits


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Credentials(StrictModel):
    email: str = Field(min_length=3, max_length=254, pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
    password: str = Field(min_length=12, max_length=256)
    device_name: str = Field(default='Edge Switch', min_length=1, max_length=100)
    device_key: str = Field(default='', max_length=128)


class Refresh(StrictModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class DeviceLogin(StrictModel):
    device_name: str = Field(default='Edge Switch', min_length=1, max_length=100)
    device_key: str = Field(default='', max_length=128)


class DevicePoll(StrictModel):
    ticket: str = Field(min_length=20, max_length=200)


class Entitlements(StrictModel):
    workspaces: int = Field(ge=1, le=10000)
    prompt_groups: int = Field(ge=0, le=10000)
    concurrency: int = Field(default=1, ge=1, le=1000)
    requests_per_minute: int = Field(default=30, ge=1, le=100000)
    session_retention_days: int = Field(default=30, ge=1, le=3650)
    tools: list[str] = Field(default_factory=lambda: ['codex'], max_length=100)
    models: list[str] = Field(default_factory=list, max_length=100)
    skills: list[str] = Field(default_factory=list, max_length=100)


class PlanInput(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    kind: Literal['subscription', 'credits'] = 'subscription'
    price_cents: int = Field(ge=1, le=100000000)
    duration_days: int = Field(ge=1, le=3660)
    credits: int = Field(ge=1, le=1000000000000)
    entitlements: Entitlements


class Publication(StrictModel):
    published: bool


class OrderInput(StrictModel):
    plan_id: str = Field(min_length=1, max_length=64)
    channel: Literal['manual', 'sandbox'] = 'manual'
    idempotency_key: str = Field(min_length=16, max_length=128)
    manual_method: Literal['wechat', 'alipay'] = 'wechat'
    intent: Literal['purchase', 'renewal'] = 'purchase'


class Confirmation(StrictModel):
    transaction_id: str = Field(min_length=1, max_length=128)
    amount_cents: int = Field(ge=1)
    currency: Literal['CNY'] = 'CNY'


class RefundInput(StrictModel):
    reference: str = Field(min_length=1, max_length=128)


class WorkspaceInput(StrictModel):
    id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=100)
    kind: Literal['local', 'ssh']


class PromptGroupInput(StrictModel):
    id: str = Field(min_length=1, max_length=200)
    name: str = Field(min_length=1, max_length=200)


class ResourceReservation(StrictModel):
    workspaces: list[WorkspaceInput] = Field(default_factory=list, max_length=10000)
    prompt_groups: list[PromptGroupInput] = Field(default_factory=list, max_length=10000)


class PaymentSettings(StrictModel):
    manual_qr_url: str = Field(max_length=2048)
    alipay_qr_url: str = Field(default='payments/manual/qr/alipay', max_length=2048)
    manual_instructions: str = Field(min_length=1, max_length=1000)


def plan_json(row) -> dict:
    result = dict(row)
    result['entitlements'] = json.loads(result['entitlements'])
    result['published'] = bool(result['published'])
    return result


def order_json(row) -> dict:
    result = dict(row)
    result['snapshot'] = json.loads(result['snapshot'])
    result['checkout'] = json.loads(result['checkout']) if result['checkout'] else None
    return result


def active_subscription(db, user_id):
    return db.execute('''SELECT * FROM subscriptions WHERE user_id=? AND revoked_at IS NULL
        AND starts_at<=? AND expires_at>? ORDER BY expires_at DESC LIMIT 1''',
                      (user_id, now(), now())).fetchone()


def grant_order(db, order_id, monetary=False):
    order = db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
    if not order or order['status'] != 'paid_pending_grant':
        return
    plan = json.loads(order['snapshot'])
    if plan['kind'] == 'wallet':
        grant_wallet(db, order)
        return
    user_id, starts = order['user_id'], now()
    # A fixed-duration purchase adds credits immediately; expiry extends on same-version renewal.
    # Cross-plan upgrades/proration are deliberately rejected before payment until rules exist.
    expires = starts + plan['duration_days'] * 86400
    if plan['kind'] == 'subscription':
        current = active_subscription(db, user_id)
        if current:
            if current['plan_id'] != plan['id'] or json.loads(order['checkout'] or '{}').get('intent') != 'renewal':
                db.execute("UPDATE orders SET status='manual_review' WHERE id=?", (order_id,))
                return
            expires = current['expires_at'] + plan['duration_days'] * 86400
        db.execute('INSERT INTO subscriptions VALUES (?,?,?,?,?,?,?,?,NULL)',
                   (uid(), user_id, order_id, plan['id'], plan['name'], starts, expires,
                    json.dumps(plan['entitlements'])))
    elif not active_subscription(db, user_id):
        db.execute("UPDATE orders SET status='manual_review' WHERE id=?", (order_id,))
        return
    lot_id = uid()
    db.execute('INSERT INTO credit_lots VALUES (?,?,?,?,?)', (lot_id, user_id, order_id, starts, expires))
    db.execute('''INSERT INTO ledger_entries
        (user_id,lot_id,order_id,kind,amount,reference,created_at) VALUES (?,?,?,'grant',?,?,?)''',
               (user_id, lot_id, order_id, plan['credits'], f'grant:{order_id}', now()))
    db.execute("UPDATE orders SET status='paid' WHERE id=?", (order_id,))
    if monetary:
        convert_legacy_credits(db, order_id)


def record_payment(db, order_id, channel, transaction_id, amount_cents, currency):
    order = db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
    if not order or order['channel'] != channel:
        raise HTTPException(404, '订单不存在或渠道不符')
    plan = json.loads(order['snapshot'])
    if plan['price_cents'] != amount_cents or plan['currency'] != currency:
        raise HTTPException(409, '到账金额或币种不符')
    payment = db.execute('SELECT * FROM payments WHERE order_id=?', (order_id,)).fetchone()
    if payment:
        if payment['transaction_id'] != transaction_id:
            raise HTTPException(409, '订单已关联其他交易，请人工对账')
        return
    try:
        db.execute('INSERT INTO payments VALUES (?,?,?,?,?,?,?,NULL)',
                   (uid(), order_id, channel, transaction_id, amount_cents, currency, now()))
    except sqlite3.IntegrityError:
        raise HTTPException(409, '此交易已用于其他订单') from None
    state = 'paid_pending_grant' if order['status'] == 'pending' and order['expires_at'] > now() else 'manual_review'
    db.execute('UPDATE orders SET status=? WHERE id=?', (state, order_id))


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    database = Database(settings.database)
    if settings.seed_default_plans:
        seed_plans(database)

    @asynccontextmanager
    async def lifespan(app):
        # Payments already persisted before a crash are safe to retry on every startup.
        with database.connect() as db:
            for row in db.execute("SELECT id FROM orders WHERE status='paid_pending_grant'").fetchall():
                grant_order(db, row['id'], settings.billing_mode == 'wallet')
        yield

    app = FastAPI(title='Edge Switch Platform', version='0.1.0', lifespan=lifespan)
    app.state.database, app.state.settings = database, settings
    app.add_middleware(CORSMiddleware, allow_origins=settings.origins,
                       allow_methods=['GET', 'POST', 'DELETE'],
                       allow_headers=['Authorization', 'Content-Type', 'X-Admin-TOTP'])

    @app.middleware('http')
    async def security_headers(request, call_next):
        # Bound streamed bodies too, including signed payment notifications.
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > (2 * 1024 * 1024 if request.url.path.startswith('/v1/') else 65536):
                return JSONResponse({'detail': '请求过大'}, status_code=413)
        request._body = bytes(body)
        response = await call_next(request)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    def rate_limit(bucket, limit=10, window=60):
        with database.connect() as db:
            db.execute('DELETE FROM login_attempts WHERE started_at<?', (now() - window,))
            row = db.execute('SELECT * FROM login_attempts WHERE bucket=?', (bucket,)).fetchone()
            if row and row['attempts'] >= limit:
                raise HTTPException(429, '请求过于频繁，请稍后重试')
            db.execute('''INSERT INTO login_attempts VALUES (?,?,1) ON CONFLICT(bucket)
                DO UPDATE SET attempts=attempts+1''', (bucket, now()))

    def current_user(authorization: str = Header(default='')):
        token = authorization.removeprefix('Bearer ')
        with database.connect() as db:
            row = db.execute('''SELECT u.*,s.id AS session_id,s.device_id FROM sessions s
                JOIN users u ON u.id=s.user_id JOIN devices d ON d.id=s.device_id
                WHERE s.access_hash=? AND s.access_expires>? AND s.revoked_at IS NULL
                AND d.revoked_at IS NULL''', (digest(token), now())).fetchone()
            if not row or not authorization.startswith('Bearer '):
                raise HTTPException(401, '请重新登录平台账号')
            return dict(row)

    def admin_reader(user=Depends(current_user)):
        if user['role'] != 'admin':
            raise HTTPException(403, '需要管理员权限')
        return user

    def admin(user=Depends(admin_reader), x_admin_totp: str = Header(default='')):
        if settings.admin_mfa_required:
            rate_limit('mfa:' + user['id'], 30)
            if not verify_totp(settings.admin_totp_secret, x_admin_totp):
                raise HTTPException(403, '需要有效的管理员动态验证码')
        return user

    def audit(db, actor, action, target):
        db.execute('INSERT INTO audit_logs(actor_id,action,target,created_at) VALUES (?,?,?,?)',
                   (actor['id'], action, target, now()))

    def payment_settings(db):
        values = {r['key']: r['value'] for r in db.execute('SELECT * FROM platform_settings')}
        return {'manual_qr_url': values.get('manual_qr_url', settings.manual_qr_url or 'payments/manual/qr/wechat'),
                'alipay_qr_url': values.get('alipay_qr_url', 'payments/manual/qr/alipay'),
                'manual_instructions': values.get('manual_instructions', settings.manual_instructions)}

    def issue_session(db, user_id, device_name, device_key=''):
        existing = db.execute('SELECT id,revoked_at FROM devices WHERE user_id=? AND client_key=?', (user_id, device_key)).fetchone() if device_key else None
        count = db.execute('SELECT COUNT(*) FROM devices WHERE user_id=? AND revoked_at IS NULL', (user_id,)).fetchone()[0]
        if (not existing or existing['revoked_at'] is not None) and count >= settings.max_devices:
            raise HTTPException(409, '已达到登录设备上限，请先撤销旧设备')
        device_id, access, refresh = existing['id'] if existing else uid(), secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        if existing:
            db.execute('UPDATE sessions SET revoked_at=? WHERE device_id=?', (now(), device_id))
            db.execute('UPDATE devices SET name=?,revoked_at=NULL WHERE id=?', (device_name, device_id))
        else:
            db.execute('INSERT INTO devices VALUES (?,?,?,?,NULL,?)', (device_id, user_id, device_name, now(), device_key))
        db.execute('INSERT INTO sessions VALUES (?,?,?,?,?,?,?,NULL)',
                   (uid(), user_id, device_id, digest(access), digest(refresh),
                    now() + settings.access_seconds, now() + settings.refresh_seconds))
        return {'access_token': access, 'refresh_token': refresh, 'token_type': 'Bearer',
                'expires_in': settings.access_seconds, 'device_id': device_id}

    @app.get('/health')
    def health():
        return {'status': 'ok', 'stage': 'B', 'gateway_available': True}

    @app.get('/auth/config')
    def auth_config():
        with database.connect() as db:
            payment = payment_settings(db)
        return {'local_auth': settings.local_auth, 'oidc': bool(settings.oidc_issuer and settings.oidc_client_id),
                'manual_methods': [method for method, key in [('wechat', 'manual_qr_url'), ('alipay', 'alipay_qr_url')] if payment[key]],
                'channels': ['manual'] + (['sandbox'] if settings.sandbox_secret else [])}

    @app.post('/auth/register', status_code=201)
    def register(body: Credentials, request: Request):
        if not settings.local_auth:
            raise HTTPException(403, '请使用平台统一身份登录')
        rate_limit('register:' + request.client.host)
        email = body.email.strip().lower()
        encoded = hash_password(body.password)
        with database.connect() as db:
            user_id = uid()
            try:
                db.execute('INSERT INTO users VALUES (?,?,?,?,?,?)',
                           (user_id, 'local:' + email, email, encoded, 'member', now()))
            except sqlite3.IntegrityError:
                raise HTTPException(409, '无法注册该账号') from None
            return issue_session(db, user_id, body.device_name, body.device_key)

    @app.post('/auth/login')
    def login(body: Credentials, request: Request):
        if not settings.local_auth:
            raise HTTPException(403, '请使用平台统一身份登录')
        rate_limit('login:' + request.client.host)
        rate_limit('account:' + digest(body.email.lower()))
        with database.connect() as db:
            user = db.execute('SELECT * FROM users WHERE identity=?', ('local:' + body.email.strip().lower(),)).fetchone()
            # Always perform the same expensive hash even if the account does not exist.
            encoded = user['password'] if user and user['password'] else '0' * 32 + ':' + '0' * 128
            valid = verify_password(body.password, encoded)
            if not user or not valid:
                raise HTTPException(401, '账号或密码错误')
            return issue_session(db, user['id'], body.device_name, body.device_key)

    @app.post('/auth/refresh')
    def refresh(body: Refresh, request: Request):
        rate_limit('refresh:' + request.client.host, 60)
        invalid = False
        with database.connect() as db:
            used = db.execute('SELECT session_id FROM refresh_history WHERE token_hash=?', (digest(body.refresh_token),)).fetchone()
            if used:
                db.execute('UPDATE sessions SET revoked_at=? WHERE id=?', (now(), used['session_id']))
                invalid = True
            else:
                row = db.execute('''SELECT s.* FROM sessions s JOIN devices d ON d.id=s.device_id
                    WHERE refresh_hash=? AND refresh_expires>? AND s.revoked_at IS NULL
                    AND d.revoked_at IS NULL''', (digest(body.refresh_token), now())).fetchone()
                if not row:
                    invalid = True
                else:
                    access, refresh_token = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
                    db.execute('INSERT INTO refresh_history VALUES (?,?)', (row['refresh_hash'], row['id']))
                    db.execute('UPDATE sessions SET access_hash=?,refresh_hash=?,access_expires=? WHERE id=?',
                               (digest(access), digest(refresh_token), now() + settings.access_seconds, row['id']))
        if invalid:
            raise HTTPException(401, '刷新令牌失效或已被使用')
        return {'access_token': access, 'refresh_token': refresh_token, 'expires_in': settings.access_seconds}

    @app.post('/auth/logout')
    def logout(user=Depends(current_user)):
        with database.connect() as db:
            db.execute('UPDATE sessions SET revoked_at=? WHERE id=?', (now(), user['session_id']))
            db.execute('UPDATE devices SET revoked_at=? WHERE id=?', (now(), user['device_id']))
        return {'ok': True}

    def oidc_metadata():
        if not settings.oidc_issuer or not settings.oidc_client_id:
            raise HTTPException(503, '统一身份登录未配置')
        if not settings.oidc_issuer.startswith('https://'):
            raise HTTPException(503, '身份服务必须使用 HTTPS')
        response = httpx.get(settings.oidc_issuer + '/.well-known/openid-configuration', timeout=10)
        response.raise_for_status()
        data = response.json()
        if data['issuer'] != settings.oidc_issuer or any(
            not data.get(key, '').startswith('https://') for key in ('device_authorization_endpoint', 'token_endpoint', 'jwks_uri')
        ):
            raise HTTPException(502, '身份服务配置无效或不支持设备授权')
        return data

    @app.post('/auth/oidc/start')
    def oidc_start(body: DeviceLogin, request: Request):
        rate_limit('oidc:' + request.client.host)
        try:
            meta = oidc_metadata()
            response = httpx.post(meta['device_authorization_endpoint'],
                                  data={'client_id': settings.oidc_client_id, 'scope': 'openid email'}, timeout=10)
            response.raise_for_status()
            data = response.json()
            ticket = secrets.token_urlsafe(32)
            verification_uri = data['verification_uri']
            complete = data.get('verification_uri_complete', verification_uri)
            if not verification_uri.startswith('https://') or not complete.startswith('https://'):
                raise ValueError('invalid verification URL')
            interval = max(5, int(data.get('interval', 5)))
            with database.connect() as db:
                db.execute('DELETE FROM oidc_logins WHERE expires_at<=?', (now(),))
                db.execute('INSERT INTO oidc_logins VALUES (?,?,?,?,?,?,?)',
                           (digest(ticket), data['device_code'], body.device_name,
                            now() + min(int(data['expires_in']), 900), now() + interval, interval, body.device_key))
            return {'ticket': ticket, 'user_code': data['user_code'], 'verification_uri': complete,
                    'interval': interval}
        except (httpx.HTTPError, KeyError, ValueError):
            raise HTTPException(502, '身份服务暂时不可用') from None

    @app.post('/auth/oidc/poll')
    def oidc_poll(body: DevicePoll, request: Request):
        rate_limit('oidc-poll:' + request.client.host, 60)
        with database.connect() as db:
            row = db.execute('SELECT * FROM oidc_logins WHERE ticket_hash=? AND expires_at>?', (digest(body.ticket), now())).fetchone()
            if not row:
                raise HTTPException(401, '授权已失效，请重新登录')
            if row['next_poll'] > now():
                return {'pending': True}
            db.execute('UPDATE oidc_logins SET next_poll=? WHERE ticket_hash=?', (now() + row['interval'], digest(body.ticket)))
            login_state = dict(row)
        try:
            meta = oidc_metadata()
            form = {'grant_type': 'urn:ietf:params:oauth:grant-type:device_code',
                    'client_id': settings.oidc_client_id, 'device_code': login_state['device_code']}
            if settings.oidc_client_secret:
                form['client_secret'] = settings.oidc_client_secret
            response = httpx.post(meta['token_endpoint'], data=form, timeout=10)
            data = response.json()
            if data.get('error') in ('authorization_pending', 'slow_down'):
                if data['error'] == 'slow_down':
                    with database.connect() as db:
                        db.execute('UPDATE oidc_logins SET interval=interval+5,next_poll=? WHERE ticket_hash=?',
                                   (now() + login_state['interval'] + 5, digest(body.ticket)))
                return {'pending': True}
            response.raise_for_status()
            key = jwt.PyJWKClient(meta['jwks_uri'], timeout=10).get_signing_key_from_jwt(data['id_token'])
            claims = jwt.decode(data['id_token'], key.key, algorithms=['RS256', 'ES256'],
                                audience=settings.oidc_client_id, issuer=settings.oidc_issuer,
                                options={'require': ['exp', 'iat', 'sub', 'iss', 'aud']})
            if not claims['sub'] or (isinstance(claims['aud'], list) and len(claims['aud']) > 1
                                    and claims.get('azp') != settings.oidc_client_id):
                raise ValueError('invalid subject/authorized party')
        except (httpx.HTTPError, jwt.PyJWTError, ValueError, KeyError):
            raise HTTPException(401, '身份授权未完成或无法验证，请重新登录') from None
        with database.connect() as db:
            deleted = db.execute('DELETE FROM oidc_logins WHERE ticket_hash=? AND expires_at>?', (digest(body.ticket), now())).rowcount
            if not deleted:
                raise HTTPException(401, '授权已被使用或过期')
            identity = settings.oidc_issuer + '#' + claims['sub']
            user = db.execute('SELECT id FROM users WHERE identity=?', (identity,)).fetchone()
            user_id = user['id'] if user else uid()
            if not user:
                db.execute('INSERT INTO users VALUES (?,?,?,NULL,?,?)',
                           (user_id, identity, claims.get('email', claims['sub']), 'member', now()))
            return issue_session(db, user_id, login_state['name'], login_state['client_key'])

    @app.get('/me')
    def me(user=Depends(current_user)):
        return {key: user[key] for key in ('id', 'email', 'role', 'device_id')}

    @app.get('/devices')
    def devices(user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT * FROM devices WHERE user_id=? AND revoked_at IS NULL', (user['id'],))]

    @app.delete('/devices/{device_id}')
    def revoke_device(device_id: str, user=Depends(current_user)):
        with database.connect() as db:
            db.execute('UPDATE devices SET revoked_at=? WHERE id=? AND user_id=?', (now(), device_id, user['id']))
            db.execute('UPDATE sessions SET revoked_at=? WHERE device_id=? AND user_id=?', (now(), device_id, user['id']))
        return {'ok': True}

    @app.get('/plans')
    def plans():
        if settings.billing_mode == 'wallet':
            return []
        with database.connect() as db:
            return [plan_json(r) for r in db.execute('SELECT * FROM plans WHERE published=1 ORDER BY price_cents')]

    @app.get('/subscription')
    def subscription(user=Depends(current_user)):
        with database.connect() as db:
            sub = active_subscription(db, user['id'])
            balance = db.execute('''SELECT COALESCE(SUM(e.amount),0) FROM ledger_entries e
                JOIN credit_lots l ON l.id=e.lot_id WHERE e.user_id=? AND l.starts_at<=? AND l.expires_at>?''',
                                 (user['id'], now(), now())).fetchone()[0]
            workspace_count = db.execute('SELECT COUNT(*) FROM workspaces WHERE user_id=?', (user['id'],)).fetchone()[0]
            prompt_count = db.execute('SELECT COUNT(*) FROM prompt_groups WHERE user_id=?', (user['id'],)).fetchone()[0]
            info = dict(sub) if sub else None
            if info:
                info['entitlements'] = json.loads(info['entitlements'])
            return {'billing_mode': settings.billing_mode, 'subscription': info, 'balance': balance, 'usage': {'workspaces': workspace_count, 'prompt_groups': prompt_count},
                    'gateway_available': settings.billing_mode == 'wallet', 'auto_renew': False}

    @app.get('/ledger')
    def ledger(before: int = 9223372036854775807, user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('''SELECT e.*,l.expires_at FROM ledger_entries e
                JOIN credit_lots l ON l.id=e.lot_id WHERE e.user_id=? AND e.id<? ORDER BY e.id DESC LIMIT 100''', (user['id'], before))]

    @app.get('/payments/manual/qr/{method}')
    def manual_qr(method: Literal['wechat', 'alipay']):
        filename = '微信收款码.png' if method == 'wechat' else '支付宝收款码.png'
        path = Path(__file__).resolve().parent.parent / 'image' / filename
        if not path.is_file():
            raise HTTPException(404, '收款码图片尚未部署')
        return FileResponse(path, media_type='image/png')

    @app.post('/orders', status_code=201)
    def create_order(body: OrderInput, user=Depends(current_user)):
        if settings.billing_mode == 'wallet':
            raise HTTPException(410, '平台已改为余额计费，请使用余额充值入口；历史订单仍可查询')
        rate_limit('order:' + user['id'], 30)
        if body.channel == 'sandbox' and not settings.sandbox_secret:
            raise HTTPException(400, '支付沙箱未启用')
        with database.connect() as db:
            payment_config = payment_settings(db)
            qr = payment_config['alipay_qr_url' if body.manual_method == 'alipay' else 'manual_qr_url']
            adapter = ManualPayment(qr, payment_config['manual_instructions']) if body.channel == 'manual' else SandboxPayment()
            if body.channel == 'manual' and not qr:
                raise HTTPException(503, '管理员尚未配置收款码')
            existing = db.execute('SELECT * FROM orders WHERE user_id=? AND idempotency_key=?', (user['id'], body.idempotency_key)).fetchone()
            if existing:
                if existing['plan_id'] != body.plan_id or existing['channel'] != body.channel:
                    raise HTTPException(409, '幂等键已用于其他商品或渠道')
                old_method = json.loads(existing['checkout'] or '{}').get('method')
                if body.channel == 'manual' and old_method and old_method != body.manual_method:
                    raise HTTPException(409, '幂等键已用于其他支付方式')
                if json.loads(existing['checkout'] or '{}').get('intent', 'purchase') != body.intent:
                    raise HTTPException(409, '幂等键已用于不同购买操作')
                return order_json(existing)
            plan = db.execute('SELECT * FROM plans WHERE id=? AND published=1', (body.plan_id,)).fetchone()
            if not plan:
                raise HTTPException(404, '套餐未发布或已停用')
            sub = active_subscription(db, user['id'])
            if plan['kind'] == 'subscription' and sub and body.intent != 'renewal':
                raise HTTPException(409, '已开通有效套餐，请使用续费入口，不可重复订阅')
            if body.intent == 'renewal' and (plan['kind'] != 'subscription' or not sub):
                raise HTTPException(409, '没有可续费的有效套餐，请重新选择订阅')
            if plan['kind'] == 'subscription' and sub and sub['plan_id'] != plan['id']:
                raise HTTPException(409, '当前套餐到期后可购买其他套餐，首版暂不支持折算升级')
            if plan['kind'] == 'credits' and not sub:
                raise HTTPException(409, '请先开通有效套餐再购买积分包')
            # Only one outstanding subscription purchase avoids paying for incompatible plans.
            if plan['kind'] == 'subscription':
                for pending in db.execute("SELECT * FROM orders WHERE user_id=? AND status IN ('pending','paid_pending_grant','manual_review')", (user['id'],)):
                    if json.loads(pending['snapshot'])['kind'] == 'subscription' and (
                        pending['status'] != 'pending' or pending['expires_at'] > now()
                    ):
                        raise HTTPException(409, '请先完成或取消已有套餐订单')
            order_id = uid()
            checkout = adapter.checkout({'id': order_id})
            checkout['intent'] = body.intent
            if body.channel == 'manual':
                checkout['method'] = body.manual_method
            db.execute('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?)',
                       (order_id, user['id'], body.idempotency_key, plan['id'], json.dumps(plan_json(plan)),
                        body.channel, 'pending', now(), now() + 1800, json.dumps(checkout)))
            return order_json(db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone())

    @app.get('/orders')
    def orders(user=Depends(current_user)):
        with database.connect() as db:
            return [order_json(r) for r in db.execute('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100', (user['id'],))]

    def owned_order(db, order_id, user):
        row = db.execute('SELECT * FROM orders WHERE id=? AND user_id=?', (order_id, user['id'])).fetchone()
        if not row:
            raise HTTPException(404, '订单不存在')
        return row

    @app.get('/orders/{order_id}')
    def order_detail(order_id: str, user=Depends(current_user)):
        with database.connect() as db:
            row = owned_order(db, order_id, user)
            if row['status'] == 'pending' and row['expires_at'] <= now():
                db.execute("UPDATE orders SET status='cancelled' WHERE id=?", (order_id,))
            grant_order(db, order_id, settings.billing_mode == 'wallet')
            return order_json(owned_order(db, order_id, user))

    @app.post('/orders/{order_id}/cancel')
    def cancel_order(order_id: str, user=Depends(current_user)):
        with database.connect() as db:
            row = owned_order(db, order_id, user)
            if row['status'] != 'pending':
                raise HTTPException(409, '仅待支付订单可以取消')
            db.execute("UPDATE orders SET status='cancelled' WHERE id=?", (order_id,))
        return {'ok': True}

    @app.post('/payments/sandbox/notify')
    async def notify(request: Request, x_payment_signature: str = Header(default='')):
        event = verify_sandbox(await request.body(), x_payment_signature, settings.sandbox_secret)
        with database.connect() as db:
            record_payment(db, event['order_id'], 'sandbox', event['transaction_id'], event['amount_cents'], event['currency'])
        # Separate committed payment receipt from the atomic grant; a crash is recoverable.
        with database.connect() as db:
            grant_order(db, event['order_id'], settings.billing_mode == 'wallet')
        return {'ok': True}

    @app.post('/entitlements/reserve')
    def reserve_resources(body: ResourceReservation, user=Depends(current_user)):
        # One transaction checks both global quotas, including concurrent installations.
        with database.connect() as db:
            sub = active_subscription(db, user['id'])
            if not sub and settings.billing_mode != 'wallet':
                raise HTTPException(403, '请先开通有效套餐再新增工作环境或提示词组')
            limits = json.loads(sub['entitlements']) if settings.billing_mode != 'wallet' else {'workspaces': 10000, 'prompt_groups': 10000}
            created = {}
            for table, resources, label in [('workspaces', body.workspaces, '工作环境'), ('prompt_groups', body.prompt_groups, '提示词组')]:
                incoming = {item.id: item for item in resources}
                existing = {r['id'] for r in db.execute(f'SELECT id FROM {table} WHERE user_id=?', (user['id'],))}
                additions = set(incoming) - existing
                if additions and len(existing) + len(additions) > limits[table]:
                    raise HTTPException(403, f'已达到{label}上限（{limits[table]}），请删除不需要的项目后重试')
                for identity in additions:
                    item = incoming[identity]
                    if table == 'workspaces':
                        db.execute('INSERT INTO workspaces VALUES (?,?,?,?,?)', (identity, user['id'], item.name, item.kind, now()))
                    else:
                        db.execute('INSERT INTO prompt_groups VALUES (?,?,?,?)', (identity, user['id'], item.name, now()))
                created[table] = sorted(additions)
            return created

    @app.get('/prompt-groups')
    def prompt_groups(user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT * FROM prompt_groups WHERE user_id=?', (user['id'],))]

    @app.delete('/prompt-groups/{group_id}')
    def remove_prompt_group(group_id: str, user=Depends(current_user)):
        with database.connect() as db:
            db.execute('DELETE FROM prompt_groups WHERE id=? AND user_id=?', (group_id, user['id']))
        return {'ok': True}

    @app.get('/workspaces')
    def workspaces(user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT * FROM workspaces WHERE user_id=?', (user['id'],))]

    @app.post('/workspaces')
    def add_workspace(body: WorkspaceInput, user=Depends(current_user)):
        with database.connect() as db:
            existing = db.execute('SELECT * FROM workspaces WHERE id=? AND user_id=?', (body.id, user['id'])).fetchone()
            if existing:
                return dict(existing)
            sub = active_subscription(db, user['id'])
            count = db.execute('SELECT COUNT(*) FROM workspaces WHERE user_id=?', (user['id'],)).fetchone()[0]
            if settings.billing_mode != 'wallet' and (not sub or count >= json.loads(sub['entitlements'])['workspaces']):
                raise HTTPException(403, '套餐未生效或已达到工作环境上限')
            db.execute('INSERT INTO workspaces VALUES (?,?,?,?,?)', (body.id, user['id'], body.name, body.kind, now()))
            return body.model_dump()

    @app.delete('/workspaces/{workspace_id}')
    def remove_workspace(workspace_id: str, user=Depends(current_user)):
        with database.connect() as db:
            db.execute('DELETE FROM workspaces WHERE id=? AND user_id=?', (workspace_id, user['id']))
        return {'ok': True}

    @app.get('/admin/overview')
    def admin_overview(user=Depends(admin_reader)):
        with database.connect() as db:
            return {
                'billing_mode': settings.billing_mode,
                'models': db.execute('SELECT COUNT(*) FROM model_routes WHERE enabled=1').fetchone()[0],
                'workspaces': db.execute('SELECT COUNT(*) FROM workspaces').fetchone()[0],
                'model_requests': db.execute('SELECT COUNT(*) FROM model_requests').fetchone()[0],
                'wallet_spent': db.execute('SELECT COALESCE(SUM(cost),0) FROM model_requests').fetchone()[0],
                'total_tokens': db.execute('SELECT COALESCE(SUM(input_tokens+output_tokens),0) FROM model_requests').fetchone()[0],
                'users': db.execute('SELECT COUNT(*) FROM users').fetchone()[0],
                'active_subscriptions': db.execute('SELECT COUNT(DISTINCT user_id) FROM subscriptions WHERE revoked_at IS NULL AND expires_at>?', (now(),)).fetchone()[0],
                'pending_orders': db.execute("SELECT COUNT(*) FROM orders WHERE status='pending' AND expires_at>?", (now(),)).fetchone()[0],
                'paid_orders': db.execute("SELECT COUNT(*) FROM orders WHERE status='paid'").fetchone()[0],
                'revenue_cents': db.execute('SELECT COALESCE(SUM(amount_cents),0) FROM payments WHERE refund_reference IS NULL').fetchone()[0],
                'published_plans': db.execute('SELECT COUNT(*) FROM plans WHERE published=1').fetchone()[0],
                'admin_mfa_required': settings.admin_mfa_required,
                'gateway_available': settings.billing_mode == 'wallet',
            }

    @app.get('/admin/users')
    def admin_users(user=Depends(admin_reader)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('''SELECT u.id,u.email,u.role,u.created_at,
                (SELECT COUNT(*) FROM workspaces w WHERE w.user_id=u.id) AS workspaces,
                (SELECT name FROM subscriptions s WHERE s.user_id=u.id AND s.revoked_at IS NULL
                  AND s.expires_at>? ORDER BY s.expires_at DESC LIMIT 1) AS subscription
                FROM users u ORDER BY u.created_at DESC,u.id LIMIT 200''', (now(),))]

    @app.get('/admin/users/{user_id}')
    def admin_user_detail(user_id: str, user=Depends(admin_reader)):
        with database.connect() as db:
            member = db.execute('SELECT id,email,role,created_at FROM users WHERE id=?', (user_id,)).fetchone()
            if not member:
                raise HTTPException(404, '用户不存在')
            sub = active_subscription(db, user_id)
            info = dict(sub) if sub else None
            if info:
                info['entitlements'] = json.loads(info['entitlements'])
            balance = db.execute('''SELECT COALESCE(SUM(e.amount),0) FROM ledger_entries e
                JOIN credit_lots l ON l.id=e.lot_id WHERE e.user_id=? AND l.starts_at<=? AND l.expires_at>?''',
                                 (user_id, now(), now())).fetchone()[0]
            return {'user': dict(member), 'subscription': info, 'balance': wallet_balance(db, user_id) if settings.billing_mode == 'wallet' else balance, 'balance_unit': 'micros' if settings.billing_mode == 'wallet' else 'credits',
                    'orders': [order_json(r) for r in db.execute('SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100', (user_id,))],
                    'devices': [dict(r) for r in db.execute('SELECT id,name,created_at,revoked_at FROM devices WHERE user_id=? ORDER BY created_at DESC,id', (user_id,))],
                    'workspaces': [dict(r) for r in db.execute('SELECT id,name,kind,created_at FROM workspaces WHERE user_id=? ORDER BY created_at DESC,id', (user_id,))]}

    @app.get('/admin/plans')
    def admin_plans(user=Depends(admin_reader)):
        with database.connect() as db:
            return [plan_json(r) for r in db.execute('SELECT * FROM plans ORDER BY created_at DESC')]

    @app.get('/admin/settings/payment')
    def get_payment_settings(user=Depends(admin_reader)):
        with database.connect() as db:
            return payment_settings(db)

    @app.post('/admin/settings/payment')
    def set_payment_settings(body: PaymentSettings, user=Depends(admin)):
        from urllib.parse import urlsplit
        for value in (body.manual_qr_url, body.alipay_qr_url):
            if not value or value in ('payments/manual/qr/wechat', 'payments/manual/qr/alipay'):
                continue
            try:
                url = urlsplit(value)
                valid = url.scheme == 'https' and url.hostname and not url.username and not url.password
            except ValueError:
                valid = False
            if not valid:
                raise HTTPException(400, '收款码须使用内置图片或不包含账号密码的 HTTPS 地址')
        with database.connect() as db:
            for key, value in body.model_dump().items():
                db.execute('INSERT INTO platform_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', (key, value))
            audit(db, user, 'payment.settings.update', 'manual')
        return body.model_dump()

    @app.post('/admin/plans', status_code=201)
    def add_plan(body: PlanInput, user=Depends(admin)):
        if settings.billing_mode == 'wallet':
            raise HTTPException(410, '已取消套餐销售，请使用模型计价与余额充值')
        with database.connect() as db:
            plan_id = uid()
            db.execute('INSERT INTO plans VALUES (?,?,?,?,?,?,?,?,0,?)',
                       (plan_id, body.name, body.kind, body.price_cents, 'CNY', body.duration_days,
                        body.credits, json.dumps(body.entitlements.model_dump()), now()))
            audit(db, user, 'plan.create', plan_id)
            return plan_json(db.execute('SELECT * FROM plans WHERE id=?', (plan_id,)).fetchone())

    @app.post('/admin/plans/{plan_id}/publish')
    def publish(plan_id: str, body: Publication, user=Depends(admin)):
        if settings.billing_mode == 'wallet':
            raise HTTPException(410, '已取消套餐销售，请使用余额充值')
        with database.connect() as db:
            plan = db.execute('SELECT * FROM plans WHERE id=?', (plan_id,)).fetchone()
            if not plan:
                raise HTTPException(404, '套餐不存在')
            if body.published:
                # A replacement version becomes the only saleable version of the same tier.
                db.execute('UPDATE plans SET published=0 WHERE lower(name)=lower(?) AND id!=?', (plan['name'], plan_id))
            if not db.execute('UPDATE plans SET published=? WHERE id=?', (int(body.published), plan_id)).rowcount:
                raise HTTPException(404, '套餐不存在')
            audit(db, user, 'plan.publish' if body.published else 'plan.disable', plan_id)
        return {'ok': True}

    @app.get('/admin/orders')
    def admin_orders(user=Depends(admin_reader)):
        with database.connect() as db:
            return [order_json(r) for r in db.execute('SELECT o.*,u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.created_at DESC,o.id DESC LIMIT 200')]

    @app.post('/admin/orders/{order_id}/confirm')
    def confirm_payment(order_id: str, body: Confirmation, user=Depends(admin)):
        with database.connect() as db:
            record_payment(db, order_id, 'manual', body.transaction_id, body.amount_cents, body.currency)
            audit(db, user, 'payment.confirm', order_id)
        with database.connect() as db:
            grant_order(db, order_id, settings.billing_mode == 'wallet')
            return order_json(db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone())

    @app.post('/admin/orders/{order_id}/retry-grant')
    def retry_grant(order_id: str, user=Depends(admin)):
        with database.connect() as db:
            order = db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
            if not order:
                raise HTTPException(404, '订单不存在')
            if order['status'] == 'manual_review':
                if not db.execute('SELECT 1 FROM payments WHERE order_id=?', (order_id,)).fetchone():
                    raise HTTPException(409, '订单尚未验证到账')
                db.execute("UPDATE orders SET status='paid_pending_grant' WHERE id=?", (order_id,))
            grant_order(db, order_id, settings.billing_mode == 'wallet')
            audit(db, user, 'grant.retry', order_id)
            return order_json(db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone())

    @app.post('/admin/orders/{order_id}/refund')
    def refund(order_id: str, body: RefundInput, user=Depends(admin)):
        # Manual channel: operator first verifies/refunds in the original payment application.
        # This records that external refund and revokes the matching unused rights atomically.
        with database.connect() as db:
            payment = db.execute('SELECT * FROM payments WHERE order_id=?', (order_id,)).fetchone()
            order = db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
            if not payment or not order:
                raise HTTPException(409, '没有可退款的已验证交易')
            if payment['refund_reference']:
                if payment['refund_reference'] != body.reference:
                    raise HTTPException(409, '已登记其他退款流水')
                return {'ok': True}
            if json.loads(order['snapshot'])['kind'] == 'wallet':
                from .gateway import wallet_summary
                amount = json.loads(order['snapshot'])['price_cents'] * 10000
                available = wallet_summary(db, order['user_id'])['available_micros']
                if order['status'] != 'paid' or available < amount:
                    raise HTTPException(409, '余额已消费或存在冻结金额，请先核算后退款')
                db.execute("INSERT INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,?,'refund',?,?)",
                           (order['user_id'], -amount, 'refund:' + order_id, now()))
            lot = db.execute('SELECT * FROM credit_lots WHERE order_id=?', (order_id,)).fetchone()
            if lot:
                consumed = db.execute("SELECT COUNT(*) FROM ledger_entries WHERE lot_id=? AND kind!='grant'", (lot['id'],)).fetchone()[0]
                # Renewal grants depend on earlier subscription expiry: refund only newest first.
                dependent = db.execute('''SELECT 1 FROM subscriptions WHERE user_id=? AND revoked_at IS NULL
                    AND expires_at>(SELECT expires_at FROM subscriptions WHERE order_id=?) LIMIT 1''', (order['user_id'], order_id)).fetchone()
                if consumed or dependent:
                    raise HTTPException(409, '权益已使用或存在后续续费，请先人工核算，不得直接登记全额退款')
                credits = json.loads(order['snapshot'])['credits']
                db.execute('''INSERT INTO ledger_entries(user_id,lot_id,order_id,kind,amount,reference,created_at)
                    VALUES (?,?,?,'refund',?,?,?)''', (order['user_id'], lot['id'], order_id, -credits, 'refund:' + order_id, now()))
            if db.execute('SELECT 1 FROM payments WHERE refund_reference=?', (body.reference,)).fetchone():
                raise HTTPException(409, '退款流水已被使用')
            db.execute('UPDATE payments SET refund_reference=? WHERE order_id=?', (body.reference, order_id))
            db.execute('UPDATE subscriptions SET revoked_at=? WHERE order_id=?', (now(), order_id))
            db.execute("UPDATE orders SET status='refunded' WHERE id=?", (order_id,))
            audit(db, user, 'refund.record', order_id)
        return {'ok': True}

    @app.get('/admin/audit')
    def audit_log(user=Depends(admin_reader)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT a.*,u.email FROM audit_logs a JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 200')]

    install_gateway(app, database, settings, current_user, admin_reader, admin, audit,
                    payment_settings, order_json, rate_limit)
    return app


app = create_app()
