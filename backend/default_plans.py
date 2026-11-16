"""Initial saleable plans. Existing operator changes are never overwritten on restart."""
import json
from .security import now

DEFAULT_PLANS = (
    ('plus', 'Plus', 2900, 100000, 3, 10, 1, 30),
    ('pro', 'Pro', 9900, 500000, 10, 50, 3, 60),
    ('max', 'Max', 29900, 2000000, 30, 200, 8, 120),
)


def seed_plans(database):
    with database.connect() as db:
        for tier, name, price, credits, spaces, prompts, concurrency, rpm in DEFAULT_PLANS:
            # The preset ID remains after operators disable it or publish a replacement.
            if db.execute('SELECT 1 FROM plans WHERE id=? OR lower(name)=lower(?)',
                          ('default-' + tier + '-v1', name)).fetchone():
                continue
            entitlements = {'workspaces': spaces, 'prompt_groups': prompts, 'concurrency': concurrency,
                            'requests_per_minute': rpm, 'session_retention_days': 30,
                            'tools': ['codex', 'claude', 'gemini', 'kimi', 'grok', 'qwen', 'copilot'],
                            'models': [], 'skills': []}
            db.execute('INSERT INTO plans VALUES (?,?,?,?,?,?,?,?,1,?)',
                       ('default-' + tier + '-v1', name, 'subscription', price, 'CNY', 30,
                        credits, json.dumps(entitlements), now()))
