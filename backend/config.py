from dataclasses import dataclass, field
import os


@dataclass
class Settings:
    billing_mode: str = field(default_factory=lambda: os.getenv('EDGE_BILLING_MODE', 'wallet'))
    encryption_key: str = field(default_factory=lambda: os.getenv('EDGE_ENCRYPTION_KEY', ''))
    database: str = field(default_factory=lambda: os.getenv('EDGE_DATABASE', 'backend/data/platform.sqlite3'))
    origins: list[str] = field(default_factory=lambda: os.getenv(
        'EDGE_ORIGINS', 'http://127.0.0.1:1420,http://localhost:1420,tauri://localhost,http://tauri.localhost,https://tauri.localhost'
    ).split(','))
    local_auth: bool = field(default_factory=lambda: os.getenv('EDGE_LOCAL_AUTH', 'true') == 'true')
    seed_default_plans: bool = field(default_factory=lambda: os.getenv('EDGE_SEED_DEFAULT_PLANS', 'true') == 'true')
    admin_totp_secret: str = field(default_factory=lambda: os.getenv('EDGE_ADMIN_TOTP_SECRET', ''))
    admin_mfa_required: bool = field(default_factory=lambda: os.getenv('EDGE_ADMIN_MFA_REQUIRED', 'false') == 'true')
    manual_qr_url: str = field(default_factory=lambda: os.getenv('EDGE_MANUAL_QR_URL', ''))
    manual_instructions: str = field(default_factory=lambda: os.getenv('EDGE_MANUAL_INSTRUCTIONS', '付款后请将订单号告知管理员，由管理员核对实际到账。'))
    sandbox_secret: str = field(default_factory=lambda: os.getenv('EDGE_SANDBOX_SECRET', ''))
    oidc_issuer: str = field(default_factory=lambda: os.getenv('EDGE_OIDC_ISSUER', '').rstrip('/'))
    oidc_client_id: str = field(default_factory=lambda: os.getenv('EDGE_OIDC_CLIENT_ID', ''))
    oidc_client_secret: str = field(default_factory=lambda: os.getenv('EDGE_OIDC_CLIENT_SECRET', ''))
    access_seconds: int = 900
    refresh_seconds: int = 30 * 86400
    max_devices: int = 10
