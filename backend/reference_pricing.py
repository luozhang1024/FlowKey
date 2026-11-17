"""Import standard token price facts from the public provider catalog used by New API.

This does not copy New API code or send channel URLs/keys to a third party.
Imported values are a preview; the administrator explicitly saves them.
"""
from datetime import datetime, timezone, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json

import httpx
from fastapi import HTTPException

SOURCE = 'https://models.dev/api.json'
LIMIT = 12 * 1024 * 1024


def parse_reference(catalog, model, tool):
    provider = {'codex': 'openai', 'claude': 'anthropic', 'deepseek': 'deepseek'}.get(tool)
    entry = catalog.get(provider, {}).get('models', {}).get(model) if provider else None
    if not isinstance(entry, dict) or not isinstance(entry.get('cost'), dict):
        raise HTTPException(404, '参考价格源中没有此供应商的精确模型 ID，请手动填写基准价')
    cost = entry['cost']
    rates = {}
    for field, source in [('input_rate', 'input'), ('output_rate', 'output'),
                          ('cache_read_rate', 'cache_read'), ('cache_write_rate', 'cache_write')]:
        try:
            raw = cost.get(source, 0) if source.startswith('cache_') else cost[source]
            if isinstance(raw, bool):
                raise ValueError()
            number = Decimal(str(raw))
            if not number.is_finite() or number < 0 or number > 1000000:
                raise ValueError()
            rates[field] = int((number * 1000000).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
        except (InvalidOperation, ValueError, KeyError, TypeError):
            raise HTTPException(502, '参考价格数据无效，请手动核对') from None
    if not rates['input_rate'] or not rates['output_rate']:
        raise HTTPException(422, '此模型不适用当前按输入输出 Token 收费的模式')
    return {'currency': 'USD', 'exchange_rate_micros': 7300000, 'discount_bps': 5000,
            **rates, 'source_url': SOURCE,
            'source_note': f'models.dev / {provider} / {model}，标准 Token 基准价；汇率为可修改的计费换算值',
            'verified_on': datetime.now(timezone(timedelta(hours=8))).date().isoformat(),
            'has_tiers': bool(cost.get('tiers') or cost.get('context_over_200k'))}


def fetch_reference(model, tool):
    if not model or len(model) > 200:
        raise HTTPException(400, '请先填写准确的模型 ID')
    try:
        with httpx.Client(timeout=20, trust_env=False, follow_redirects=False) as client:
            with client.stream('GET', SOURCE) as response:
                response.raise_for_status()
                content = bytearray()
                for chunk in response.iter_bytes():
                    content.extend(chunk)
                    if len(content) > LIMIT:
                        raise ValueError('catalog too large')
        catalog = json.loads(content)
        if not isinstance(catalog, dict):
            raise ValueError('invalid catalog')
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, '暂时无法读取参考价格，可稍后重试或手动填写；当前配置未改变') from None
    return parse_reference(catalog, model, tool)
