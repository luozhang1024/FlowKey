"""Server-owned monetary wallet, model routes and conservative usage settlement.

Upstream keys never leave this module. Unknown outcomes retain their hold until
an operator reconciles them; reconnects never replay a model request.
"""
import asyncio
import json
import secrets
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from .security import digest, now, uid

MICROS = 1_000_000


def wallet_balance(db, user_id):
    return db.execute('SELECT COALESCE(SUM(amount),0) FROM wallet_entries WHERE user_id=?', (user_id,)).fetchone()[0]


def wallet_summary(db, user_id):
    balance = wallet_balance(db, user_id)
    held = db.execute("SELECT COALESCE(SUM(reserved),0) FROM model_requests WHERE user_id=? AND state IN ('running','review')", (user_id,)).fetchone()[0]
    stats = db.execute('''SELECT COUNT(*) AS requests,COALESCE(SUM(cost),0) AS spent,
        COALESCE(SUM(input_tokens),0) AS input_tokens,COALESCE(SUM(output_tokens),0) AS output_tokens,
        COALESCE(SUM(cached_tokens),0) AS cached_tokens FROM model_requests WHERE user_id=?''', (user_id,)).fetchone()
    return {'balance_micros': balance, 'held_micros': held, 'available_micros': max(0, balance-held),
            'currency': 'CNY', 'billing_mode': 'wallet', **dict(stats)}


def grant_wallet(db, order):
    plan = json.loads(order['snapshot'])
    # Idempotent, additive monetary ledger. No expiry, no subscription dependency.
    db.execute("INSERT OR IGNORE INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,?,'recharge',?,?)",
               (order['user_id'], plan['price_cents'] * 10000, 'recharge:' + order['id'], now()))
    db.execute("UPDATE orders SET status='paid' WHERE id=?", (order['id'],))


def convert_legacy_credits(db, order_id=None):
    """User-approved migration at original verified price, rounded down to micros.

    Spend the converted legacy credits in their original append-only ledger so
    retries or an old refund route cannot recreate or refund the same value.
    """
    rows = db.execute('''SELECT l.*,o.snapshot,p.amount_cents FROM credit_lots l
        JOIN orders o ON o.id=l.order_id JOIN payments p ON p.order_id=o.id
        WHERE o.status='paid' AND p.refund_reference IS NULL AND l.starts_at<=? AND l.expires_at>?
        AND (? IS NULL OR o.id=?)''', (now(), now(), order_id, order_id)).fetchall()
    for lot in rows:
        reference = 'legacy-conversion:' + lot['order_id']
        if db.execute('SELECT 1 FROM wallet_entries WHERE reference=?', (reference,)).fetchone():
            continue
        remaining = db.execute('SELECT COALESCE(SUM(amount),0) FROM ledger_entries WHERE lot_id=?', (lot['id'],)).fetchone()[0]
        original = json.loads(lot['snapshot'])['credits']
        if remaining <= 0:
            continue
        amount = lot['amount_cents'] * 10000 * min(remaining, original) // original
        db.execute("INSERT INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,?,'legacy_conversion',?,?)",
                   (lot['user_id'], amount, reference, now()))
        db.execute("INSERT INTO ledger_entries(user_id,lot_id,order_id,kind,amount,reference,created_at) VALUES (?,?,?,'wallet_conversion',?,?,?)",
                   (lot['user_id'], lot['id'], lot['order_id'], -remaining, reference, now()))


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Recharge(Strict):
    amount_cents: int = Field(ge=1, le=10000000)
    method: str = Field(pattern='^(wechat|alipay)$')
    idempotency_key: str = Field(min_length=16, max_length=128)


RATE_KEYS = ('input_rate', 'output_rate', 'cache_read_rate', 'cache_write_rate')


class DiscountPricing(Strict):
    # Micro-units of the source currency per million tokens.
    currency: str = Field(pattern='^(CNY|USD)$')
    exchange_rate_micros: int = Field(ge=1, le=1000000000)
    discount_bps: int = Field(default=5000, ge=1, le=10000)
    input_rate: int = Field(ge=1, le=1000000000000)
    output_rate: int = Field(ge=1, le=1000000000000)
    cache_read_rate: int = Field(ge=0, le=1000000000000)
    cache_write_rate: int = Field(ge=0, le=1000000000000)
    source_url: str = Field(default='', max_length=1000)
    source_note: str = Field(default='', max_length=500)
    verified_on: str = Field(default='', max_length=10)


def discounted_rates(pricing):
    if pricing.currency == 'CNY' and pricing.exchange_rate_micros != MICROS:
        raise HTTPException(400, '人民币参考价的换算汇率必须为 1')
    rates = {key: int((Decimal(getattr(pricing, key)) * pricing.exchange_rate_micros *
                      pricing.discount_bps / (MICROS * 10000)).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
             for key in RATE_KEYS}
    if any(rates[key] < 1 for key in ('input_rate', 'output_rate')) or any(value > 1000000000000 for value in rates.values()):
        raise HTTPException(400, '折后单价超出有效范围，请检查参考价格、汇率和折扣')
    return rates


class Route(Strict):
    id: str = Field(default='', max_length=64, pattern=r'^[a-zA-Z0-9_-]*$')
    name: str = Field(min_length=1, max_length=100)
    tool: str = Field(pattern='^(codex|claude|deepseek)$')
    base_url: str = Field(min_length=8, max_length=1000)
    model: str = Field(min_length=1, max_length=200, pattern=r'^[a-zA-Z0-9._:/-]+$')
    api_key: str = Field(default='', max_length=4096)
    proxy_url: str | None = Field(default=None, max_length=2048)
    use_platform_proxy: bool = False
    pricing: DiscountPricing | None = None
    # All rates are micro-CNY per ONE MILLION tokens, not per token.
    input_rate: int = Field(ge=1, le=1000000000000)
    output_rate: int = Field(ge=1, le=1000000000000)
    cache_read_rate: int = Field(ge=0, le=1000000000000)
    cache_write_rate: int = Field(ge=0, le=1000000000000)
    enabled: bool = False
    max_output: int = Field(default=4096, ge=64, le=32768)


class GatewaySession(Strict):
    route_id: str = Field(min_length=1, max_length=64)


class EgressSettings(Strict):
    proxy_url: str | None = Field(default=None, max_length=2048)


def validate_proxy(value):
    try:
        proxy = urlsplit(value)
        if proxy.scheme not in ('http', 'https', 'socks5') or not proxy.hostname or not proxy.port or proxy.query or proxy.fragment:
            raise ValueError()
    except ValueError:
        raise HTTPException(400, '代理须为包含端口的 HTTP(S) 或 SOCKS5 地址') from None


class Reconcile(Strict):
    cost_micros: int = Field(ge=0, le=10000000000000)
    reason: str = Field(min_length=5, max_length=200)


def public_route(row, admin=False):
    keys = ('id', 'name', 'tool', 'model', 'input_rate', 'output_rate', 'cache_read_rate', 'cache_write_rate', 'max_output', 'version')
    value = {key: row[key] for key in keys}
    if admin:
        value.update(base_url=row['base_url'], enabled=bool(row['enabled']), has_key=bool(row['secret']), has_proxy=bool(row['proxy_secret']))
        value['use_platform_proxy'] = bool(row['use_platform_proxy'])
        value['pricing'] = json.loads(row['pricing']) if row['pricing'] else None
    return value


def calculate_cost(route, usage):
    inp, out, cached, write = usage
    numerator = (max(0, inp-cached) * route['input_rate'] + out * route['output_rate'] +
                 cached * route['cache_read_rate'] + write * route['cache_write_rate'])
    return (numerator + MICROS - 1) // MICROS


def usage_tuple(value, protocol):
    """Reject absent/malformed usage rather than silently billing zero."""
    if not isinstance(value, dict):
        raise ValueError('missing usage')
    if protocol == 'chat':
        inp, out = value['prompt_tokens'], value['completion_tokens']
        cached, write = value.get('prompt_cache_hit_tokens', value.get('prompt_tokens_details', {}).get('cached_tokens', 0)), 0
    else:
        inp, out = value['input_tokens'], value['output_tokens']
        cached = value.get('cache_read_input_tokens', value.get('input_tokens_details', {}).get('cached_tokens', 0))
        write = value.get('cache_creation_input_tokens', 0)
        if protocol == 'anthropic':
            # Anthropic input_tokens excludes cache reads/writes.
            inp += cached
    values = (inp, out, cached, write)
    if any(type(v) is not int or v < 0 or v > 100000000 for v in values) or cached > inp:
        raise ValueError('invalid usage')
    return values


def install_gateway(app, database, settings, current_user, admin_reader, admin, audit, payment_settings, order_json, rate_limit):
    def cipher():
        try:
            return Fernet(settings.encryption_key.encode())
        except (ValueError, TypeError):
            raise HTTPException(503, '服务器尚未配置模型密钥加密，请配置 EDGE_ENCRYPTION_KEY') from None

    def encrypt(value):
        return cipher().encrypt(value.encode()).decode() if value else ''

    def decrypt(value):
        try:
            return cipher().decrypt(value.encode()).decode() if value else ''
        except InvalidToken:
            raise HTTPException(503, '模型密钥无法解密，请管理员检查服务器加密配置') from None

    @app.get('/wallet')
    def wallet(user=Depends(current_user)):
        with database.connect() as db:
            return wallet_summary(db, user['id'])

    @app.get('/wallet/ledger')
    def wallet_ledger(before: int = 9223372036854775807, user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT * FROM wallet_entries WHERE user_id=? AND id<? ORDER BY id DESC LIMIT 100', (user['id'], before))]

    @app.post('/wallet/recharge', status_code=201)
    def recharge(body: Recharge, user=Depends(current_user)):
        rate_limit('order:' + user['id'], 30)
        from .payments import ManualPayment
        with database.connect() as db:
            existing = db.execute('SELECT * FROM orders WHERE user_id=? AND idempotency_key=?', (user['id'], body.idempotency_key)).fetchone()
            if existing:
                plan, checkout = json.loads(existing['snapshot']), json.loads(existing['checkout'])
                if plan['kind'] != 'wallet' or plan['price_cents'] != body.amount_cents or checkout.get('method') != body.method:
                    raise HTTPException(409, '此订单键已用于其他金额或支付方式')
                return order_json(existing)
            config = payment_settings(db)
            qr = config['manual_qr_url' if body.method == 'wechat' else 'alipay_qr_url']
            if not qr:
                raise HTTPException(503, '管理员尚未配置收款码')
            plan_id, order_id = uid(), uid()
            plan = {'id': plan_id, 'name': '余额充值', 'kind': 'wallet', 'price_cents': body.amount_cents,
                    'currency': 'CNY', 'credits': body.amount_cents * 10000, 'duration_days': 3660, 'entitlements': {}}
            db.execute('INSERT INTO plans VALUES (?,?,?,?,?,?,?,?,0,?)',
                       (plan_id, plan['name'], 'wallet', body.amount_cents, 'CNY', 3660, plan['credits'], '{}', now()))
            checkout = ManualPayment(qr, config['manual_instructions']).checkout({'id': order_id})
            checkout.update(method=body.method, intent='recharge')
            db.execute('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?)', (order_id, user['id'], body.idempotency_key, plan_id,
                       json.dumps(plan), 'manual', 'pending', now(), now()+1800, json.dumps(checkout)))
            return order_json(db.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone())

    @app.get('/models')
    def models(user=Depends(current_user)):
        with database.connect() as db:
            return [public_route(r) for r in db.execute('SELECT * FROM model_routes WHERE enabled=1 ORDER BY tool,name')]

    @app.get('/admin/models')
    def routes(user=Depends(admin_reader)):
        with database.connect() as db:
            return [public_route(r, True) for r in db.execute('SELECT * FROM model_routes ORDER BY tool,name')]

    @app.get('/admin/pricing/reference')
    def pricing_reference(model: str, tool: str, user=Depends(admin_reader)):
        from .reference_pricing import fetch_reference
        return fetch_reference(model, tool)

    @app.get('/admin/settings/egress')
    def egress_settings(user=Depends(admin_reader)):
        with database.connect() as db:
            row = db.execute("SELECT value FROM platform_settings WHERE key='egress_proxy'").fetchone()
            return {'configured': bool(row and row['value'])}

    @app.post('/admin/settings/egress')
    def save_egress(body: EgressSettings, user=Depends(admin)):
        if body.proxy_url:
            validate_proxy(body.proxy_url)
        with database.connect() as db:
            if body.proxy_url is not None:
                db.execute("INSERT INTO platform_settings(key,value) VALUES ('egress_proxy',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                           (encrypt(body.proxy_url),))
                audit(db, user, 'egress.update', 'platform')
            row = db.execute("SELECT value FROM platform_settings WHERE key='egress_proxy'").fetchone()
            return {'configured': bool(row and row['value'])}

    @app.post('/admin/models')
    def save_route(body: Route, user=Depends(admin)):
        try:
            url = urlsplit(body.base_url)
            if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
                raise ValueError()
            if body.proxy_url:
                proxy = urlsplit(body.proxy_url)
                if proxy.scheme not in ('http', 'https', 'socks5') or not proxy.hostname or not proxy.port or proxy.query or proxy.fragment:
                    raise ValueError()
        except ValueError:
            raise HTTPException(400, 'API 地址须为 HTTPS；代理须为包含端口的 HTTP(S) 或 SOCKS5 地址') from None
        with database.connect() as db:
            old = db.execute('SELECT * FROM model_routes WHERE id=?', (body.id,)).fetchone() if body.id else None
            if body.id and not old:
                raise HTTPException(404, '模型配置不存在')
            pricing = body.pricing
            # Older clients omit pricing; preserve the configured pricing policy.
            if 'pricing' not in body.model_fields_set and old and old['pricing']:
                pricing = DiscountPricing.model_validate(json.loads(old['pricing']))
            rates = discounted_rates(pricing) if pricing else {key: getattr(body, key) for key in RATE_KEYS}
            if pricing:
                if pricing.source_url:
                    source = urlsplit(pricing.source_url)
                    if source.scheme != 'https' or not source.hostname or source.username or source.password:
                        raise HTTPException(400, '参考价格来源须为不含凭据的 HTTPS 地址')
                if pricing.verified_on:
                    try:
                        checked = date.fromisoformat(pricing.verified_on)
                        if checked > date.today():
                            raise ValueError()
                    except ValueError:
                        raise HTTPException(400, '价格核对日期须为有效日期且不晚于今天') from None
                if body.enabled and (not (pricing.source_url or pricing.source_note.strip()) or not pricing.verified_on):
                    raise HTTPException(400, '发布折扣模型前，请填写价格来源和核对日期')
            secret = encrypt(body.api_key) if body.api_key else old['secret'] if old else ''
            proxy = encrypt(body.proxy_url) if body.proxy_url is not None else old['proxy_secret'] if old else ''
            if not secret:
                raise HTTPException(400, '请填写上游 API 密钥')
            route_id = body.id or uid()
            values = (route_id, body.name, body.tool, body.base_url.rstrip('/'), body.model, secret, proxy,
                      *(rates[key] for key in RATE_KEYS),
                      int(body.enabled), body.max_output, old['version']+1 if old else 1)
            db.execute('''INSERT INTO model_routes(id,name,tool,base_url,model,secret,proxy_secret,input_rate,output_rate,
                cache_read_rate,cache_write_rate,enabled,max_output,version,use_platform_proxy,pricing)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                name=excluded.name,tool=excluded.tool,base_url=excluded.base_url,model=excluded.model,secret=excluded.secret,
                proxy_secret=excluded.proxy_secret,input_rate=excluded.input_rate,output_rate=excluded.output_rate,
                cache_read_rate=excluded.cache_read_rate,cache_write_rate=excluded.cache_write_rate,enabled=excluded.enabled,
                max_output=excluded.max_output,version=excluded.version,use_platform_proxy=excluded.use_platform_proxy,
                pricing=excluded.pricing''',
                (*values, int(body.use_platform_proxy), json.dumps(pricing.model_dump()) if pricing else None))
            audit(db, user, 'model.save', route_id)
            return public_route(db.execute('SELECT * FROM model_routes WHERE id=?', (route_id,)).fetchone(), True)

    @app.get('/usage')
    def usage(user=Depends(current_user)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT * FROM model_requests WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100', (user['id'],))]

    @app.get('/admin/usage')
    def all_usage(user=Depends(admin_reader)):
        with database.connect() as db:
            return [dict(r) for r in db.execute('SELECT r.*,u.email FROM model_requests r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC,r.id DESC LIMIT 200')]

    @app.get('/admin/wallets')
    def wallets(user=Depends(admin_reader)):
        with database.connect() as db:
            return [{'id': r['id'], 'email': r['email'], **wallet_summary(db, r['id'])} for r in db.execute('SELECT id,email FROM users ORDER BY created_at DESC LIMIT 200').fetchall()]

    def settle(request_id, state, usage=None, upstream_id='', override=None):
        with database.connect() as db:
            row = db.execute('SELECT * FROM model_requests WHERE id=?', (request_id,)).fetchone()
            if not row or row['state'] not in ('running', 'review'):
                return
            cost = override if override is not None else calculate_cost(json.loads(row['price_snapshot']), usage) if usage else 0
            if state == 'settled':
                db.execute("INSERT INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,?,'usage',?,?)",
                           (row['user_id'], -cost, 'request:' + request_id, now()))
            vals = usage or (0, 0, 0, 0)
            db.execute('''UPDATE model_requests SET state=?,cost=?,input_tokens=?,output_tokens=?,cached_tokens=?,cache_write_tokens=?,upstream_id=?,finished_at=? WHERE id=?''',
                       (state, cost, *vals, upstream_id[:200], now(), request_id))

    @app.post('/admin/usage/{request_id}/reconcile')
    def reconcile(request_id: str, body: Reconcile, user=Depends(admin)):
        with database.connect() as db:
            row = db.execute('SELECT * FROM model_requests WHERE id=?', (request_id,)).fetchone()
            if not row or row['state'] != 'review':
                raise HTTPException(409, '仅待对账请求可以人工结算')
            # Record within the same transaction as the debit; never release a live request.
            db.execute("INSERT INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,?,'usage',?,?)",
                       (row['user_id'], -body.cost_micros, 'request:' + request_id, now()))
            db.execute("UPDATE model_requests SET state='settled',cost=?,finished_at=? WHERE id=?", (body.cost_micros, now(), request_id))
            audit(db, user, 'usage.reconcile', request_id + ':' + body.reason)
        return {'ok': True}

    @app.post('/gateway/sessions')
    def issue_gateway_session(body: GatewaySession, user=Depends(current_user)):
        with database.connect() as db:
            route = db.execute('SELECT * FROM model_routes WHERE id=? AND enabled=1', (body.route_id,)).fetchone()
            if not route:
                raise HTTPException(404, '模型未配置或已停用')
            if wallet_summary(db, user['id'])['available_micros'] <= 0:
                raise HTTPException(402, '余额不足，请先充值；如有待对账用量，请联系管理员')
            token, session_id = secrets.token_urlsafe(40), uid()
            db.execute('INSERT INTO gateway_sessions VALUES (?,?,?,?,?,?,NULL)',
                       (session_id, user['id'], user['device_id'], digest(token), route['id'], now()+1800))
            return {'id': session_id, 'token': token, 'expires_in': 1800, 'route': public_route(route)}

    @app.delete('/gateway/sessions/{session_id}')
    def revoke_gateway_session(session_id: str, user=Depends(current_user)):
        with database.connect() as db:
            db.execute('UPDATE gateway_sessions SET revoked_at=? WHERE id=? AND user_id=?', (now(), session_id, user['id']))
        return {'ok': True}

    def gateway_user(authorization: str = Header(default=''), x_api_key: str = Header(default='')):
        token = authorization.removeprefix('Bearer ') if authorization.startswith('Bearer ') else x_api_key
        with database.connect() as db:
            row = db.execute('''SELECT g.* FROM gateway_sessions g JOIN devices d ON d.id=g.device_id
                WHERE g.token_hash=? AND g.revoked_at IS NULL AND g.expires_at>? AND d.revoked_at IS NULL''', (digest(token), now())).fetchone()
            if not row:
                raise HTTPException(401, '模型访问凭证已过期，请在平台重新发起对话')
            return dict(row)

    async def forward(protocol, request, actor):
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(400, '模型请求无效') from None
        if not isinstance(body, dict):
            raise HTTPException(400, '模型请求无效')
        rate_limit('model:' + actor['user_id'], 60)
        with database.connect() as db:
            route_row = db.execute('SELECT * FROM model_routes WHERE id=? AND enabled=1', (actor['route_id'],)).fetchone()
            if not route_row:
                raise HTTPException(403, '模型已被管理员停用')
            route = dict(route_row)
            if route['use_platform_proxy']:
                node = db.execute("SELECT value FROM platform_settings WHERE key='egress_proxy'").fetchone()
                if not node or not node['value']:
                    raise HTTPException(503, '平台出口节点未配置，请联系管理员')
                route['proxy_secret'] = node['value']
            expected = {'codex': 'responses', 'claude': 'anthropic', 'deepseek': 'chat'}[route['tool']]
            if protocol != expected or body.get('model') != route['model']:
                raise HTTPException(403, '访问凭证仅允许调用所选工具和模型')
            # No remote media, callbacks, background jobs or persistent response references.
            forbidden = ('previous_response_id', 'conversation', 'background', 'webhook', 'service_tier')
            if any(body.get(k) for k in forbidden):
                raise HTTPException(400, '此调用选项暂不支持计费')
            tools = body.get('tools', [])
            if not isinstance(tools, list) or any(not isinstance(t, dict) or
                    (protocol == 'responses' and t.get('type') not in ('function', 'custom')) or
                    (protocol == 'chat' and t.get('type') != 'function') or
                    (protocol == 'anthropic' and t.get('type', 'custom') != 'custom') for t in tools):
                raise HTTPException(400, '当前仅支持客户端本地工具，不支持上游另收费的托管工具')
            text = json.dumps(body, ensure_ascii=False)
            if any(k in text for k in ('"image_url"', '"input_image"', '"file_id"', '"input_file"', '"input_audio"', '"computer_use_preview"', '"web_search"')):
                raise HTTPException(400, '当前网关仅支持文本与本地工具调用')
            if body.get('stream') not in (None, False, True):
                raise HTTPException(400, 'stream 参数无效')
            key = {'responses': 'max_output_tokens', 'anthropic': 'max_tokens', 'chat': 'max_tokens'}[protocol]
            maximum = body.get(key, body.get('max_completion_tokens', route['max_output']))
            if type(maximum) is not int or not 1 <= maximum <= route['max_output']:
                raise HTTPException(400, f"单次输出上限为 {route['max_output']} Token")
            body.pop('max_completion_tokens', None)
            body[key] = maximum
            if protocol == 'responses':
                body['store'] = False
            if protocol == 'chat' and body.get('stream'):
                body['stream_options'] = {'include_usage': True}
            wallet = wallet_summary(db, actor['user_id'])
            if wallet['held_micros']:
                raise HTTPException(409, '已有进行中或待对账的请求，请等待结算后再继续')
            # UTF-8 bytes plus framing is a conservative text token bound. Reserve
            # the full available wallet to serialize parallel spends across workers.
            input_bound = len(json.dumps(body, ensure_ascii=False).encode()) + 4096
            upper = (input_bound * max(route['input_rate'], route['cache_read_rate'], route['cache_write_rate']) + maximum * route['output_rate'] + MICROS - 1) // MICROS
            if upper > wallet['available_micros'] or wallet['available_micros'] <= 0:
                raise HTTPException(402, '余额不足以覆盖本次请求的最大费用，请充值或缩短对话和输出长度')
            request_id = uid()
            db.execute('''INSERT INTO model_requests(id,user_id,route_id,model,tool,state,reserved,price_snapshot,created_at)
                VALUES (?,?,?,?,?,'running',?,?,?)''', (request_id, actor['user_id'], route['id'], route['model'], route['tool'],
                wallet['available_micros'], json.dumps(public_route(route)), now()))
        path = {'responses': '/responses', 'anthropic': '/messages', 'chat': '/chat/completions'}[protocol]
        client = None
        try:
            api_key, proxy = decrypt(route['secret']), decrypt(route['proxy_secret'])
            client = httpx.AsyncClient(proxy=proxy or None, trust_env=False, follow_redirects=False,
                                       timeout=httpx.Timeout(120, connect=15), limits=httpx.Limits(max_connections=10))
            headers = {'Content-Type': 'application/json'}
            if protocol == 'anthropic':
                headers.update({'x-api-key': api_key, 'anthropic-version': '2023-06-01'})
            else:
                headers['Authorization'] = 'Bearer ' + api_key
            upstream = await client.send(client.build_request('POST', route['base_url'] + path, headers=headers, json=body), stream=True)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            settle(request_id, 'failed')
            if client:
                await client.aclose()
            raise HTTPException(503, '无法连接上游模型；如配置了代理，请管理员检查代理状态') from None
        except BaseException:
            settle(request_id, 'review')
            if client:
                await client.aclose()
            raise HTTPException(502, '模型请求状态待核对，请稍后联系管理员') from None
        if upstream.status_code != 200:
            settle(request_id, 'failed' if 400 <= upstream.status_code < 500 else 'review')
            await upstream.aclose()
            await client.aclose()
            raise HTTPException(502, f'上游模型返回错误（{upstream.status_code}），请管理员检查模型配置')
        if not body.get('stream'):
            try:
                payload = bytearray()
                async for chunk in upstream.aiter_bytes():
                    payload.extend(chunk)
                    if len(payload) > 8 * 1024 * 1024:
                        raise ValueError('response too large')
                value = json.loads(payload)
                usage = usage_tuple(value.get('usage'), protocol)
                settle(request_id, 'settled', usage, value.get('id', ''))
                return JSONResponse(value, headers={'X-Request-Id': request_id})
            except (ValueError, KeyError, TypeError, httpx.HTTPError):
                settle(request_id, 'review')
                raise HTTPException(502, '上游未提供有效用量，已暂停后续消费，等待管理员对账') from None
            except BaseException:
                settle(request_id, 'review')
                raise
            finally:
                await upstream.aclose()
                await client.aclose()

        async def stream():
            usage, usage_data, terminal, upstream_id = None, {}, False, ''
            try:
                event_lines = []
                async for line in upstream.aiter_lines():
                    if len(line) > 1024 * 1024:
                        raise ValueError('event too large')
                    if line:
                        event_lines.append(line)
                        if sum(map(len, event_lines)) > 1024 * 1024:
                            raise ValueError('event too large')
                        continue
                    data = '\n'.join(v[5:].lstrip() for v in event_lines if v.startswith('data:'))
                    if data == '[DONE]':
                        terminal = protocol == 'chat' or terminal
                    elif data:
                        event = json.loads(data)
                        if not isinstance(event, dict):
                            raise ValueError('invalid event')
                        if protocol == 'chat' and event.get('usage'):
                            usage = usage_tuple(event['usage'], protocol)
                            upstream_id = event.get('id', '')
                        elif protocol == 'responses' and event.get('type') == 'response.completed':
                            response = event['response']
                            if response.get('status') not in (None, 'completed'):
                                raise ValueError('incomplete response')
                            usage = usage_tuple(response.get('usage'), protocol)
                            upstream_id, terminal = response.get('id', ''), True
                        elif protocol == 'anthropic':
                            if event.get('type') == 'message_start':
                                usage_data.update(event['message'].get('usage', {}))
                                upstream_id = event['message'].get('id', '')
                            elif event.get('type') == 'message_delta':
                                usage_data.update(event.get('usage', {}))
                            elif event.get('type') == 'message_stop':
                                usage, terminal = usage_tuple(usage_data, protocol), True
                    # Settle before delivering the terminal frame: clients may
                    # close immediately after it, which must not create a false hold.
                    if terminal and usage is not None:
                        settle(request_id, 'settled', usage, upstream_id)
                    yield ('\n'.join(event_lines) + '\n\n').encode()
                    event_lines = []
                if usage is not None and terminal:
                    settle(request_id, 'settled', usage, upstream_id)
                else:
                    settle(request_id, 'review')
            except (asyncio.CancelledError, GeneratorExit):
                settle(request_id, 'review')
                raise
            except Exception:
                settle(request_id, 'review')
                yield b'event: error\ndata: {"error":{"message":"Stream interrupted; usage awaits reconciliation","type":"gateway_error"}}\n\n'
            finally:
                await upstream.aclose()
                await client.aclose()
        return StreamingResponse(stream(), media_type='text/event-stream', headers={'X-Request-Id': request_id, 'X-Accel-Buffering': 'no'})

    @app.post('/v1/chat/completions')
    async def chat(request: Request, actor=Depends(gateway_user)):
        return await forward('chat', request, actor)

    @app.post('/v1/responses')
    async def responses(request: Request, actor=Depends(gateway_user)):
        return await forward('responses', request, actor)

    @app.post('/v1/messages')
    async def messages(request: Request, actor=Depends(gateway_user)):
        return await forward('anthropic', request, actor)

    # A process crash must never release possibly consumed upstream work.
    with database.connect() as db:
        db.execute("UPDATE model_requests SET state='review' WHERE state='running'")
        if settings.billing_mode == 'wallet':
            convert_legacy_credits(db)
