"""Payment adapters never decide prices or grant entitlements."""
import hashlib
import hmac
import json
from typing import Protocol
from fastapi import HTTPException
from .security import now


class PaymentAdapter(Protocol):
    def checkout(self, order: dict) -> dict: ...


class ManualPayment:
    def __init__(self, qr_url: str, instructions: str):
        self.qr_url, self.instructions = qr_url, instructions

    def checkout(self, order: dict) -> dict:
        return {'qr_url': self.qr_url, 'instructions': self.instructions, 'automatic': False}


class SandboxPayment:
    def checkout(self, order: dict) -> dict:
        return {'qr_url': '', 'automatic': True, 'instructions': '支付沙箱：不收取真实资金，请使用服务端模拟通知完成联调。'}


def verify_sandbox(body: bytes, signature: str, secret: str) -> dict:
    if not secret:
        raise HTTPException(404, '沙箱未启用')
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), signature.encode()):
        raise HTTPException(401, '支付签名无效')
    try:
        event = json.loads(body)
        if abs(now() - int(event['timestamp'])) > 300 or event['merchant'] != 'edge-sandbox':
            raise ValueError()
        if event['status'] != 'success' or type(event['amount_cents']) is not int:
            raise ValueError()
        if not isinstance(event['transaction_id'], str) or not 1 <= len(event['transaction_id']) <= 128:
            raise ValueError()
        if not isinstance(event['order_id'], str) or not isinstance(event['currency'], str):
            raise ValueError()
        return event
    except (ValueError, KeyError, TypeError):
        raise HTTPException(400, '支付通知字段无效') from None
