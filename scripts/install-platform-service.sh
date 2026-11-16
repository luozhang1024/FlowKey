#!/bin/sh
# Run as root after uploading backend/ to /opt/edge-switch and installing its venv.
set -eu
root=/opt/edge-switch
test -x "$root/.venv/bin/python"
test -f "$root/backend/edge-switch.service"
if ! id edge-switch >/dev/null 2>&1; then
    useradd --system --home-dir /var/lib/edge-switch --shell /usr/sbin/nologin edge-switch
fi
install -d -o root -g root -m 700 /etc/edge-switch
install -d -o edge-switch -g edge-switch -m 700 /var/lib/edge-switch
cd "$root"
"$root/.venv/bin/python" - <<'PY'
import base64
import os
import secrets
from pathlib import Path

config = Path('/etc/edge-switch/platform.env')
if not config.exists():
    secret = base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')
    config.write_text(
        'EDGE_DATABASE=/var/lib/edge-switch/platform.sqlite3\n'
        'EDGE_LOCAL_AUTH=true\nEDGE_SEED_DEFAULT_PLANS=true\n'
        'EDGE_ORIGINS=tauri://localhost,http://tauri.localhost,https://tauri.localhost,http://127.0.0.1:1420,http://localhost:1420\n'
        f'EDGE_ADMIN_TOTP_SECRET={secret}\n'
        'EDGE_MANUAL_QR_URL=\nEDGE_SANDBOX_SECRET=\n'
        'EDGE_OIDC_ISSUER=\nEDGE_OIDC_CLIENT_ID=\n', encoding='utf-8')
    config.chmod(0o600)
for line in config.read_text(encoding='utf-8').splitlines():
    if line and not line.startswith('#'):
        key, value = line.split('=', 1)
        os.environ[key] = value

from backend.config import Settings
from backend.db import Database
from backend.default_plans import seed_plans
from backend.security import hash_password, now, uid
database = Database(Settings().database)
seed_plans(database)
with database.connect() as db:
    if not db.execute("SELECT 1 FROM users WHERE role='admin' LIMIT 1").fetchone():
        password = secrets.token_urlsafe(24)
        email = 'admin@edge-switch.local'
        db.execute('INSERT INTO users VALUES (?,?,?,?,?,?)',
                   (uid(), 'local:' + email, email, hash_password(password), 'admin', now()))
        # Operator-only bootstrap credentials, never returned by the API or logged.
        credentials = Path('/etc/edge-switch/initial-admin.txt')
        credentials.write_text(
            f'Administrator email: {email}\nPassword: {password}\n'
            f'Authenticator Base32 secret: {os.environ["EDGE_ADMIN_TOTP_SECRET"]}\n'
            'Keep this file private. Enroll the secret in an authenticator for admin operations.\n',
            encoding='utf-8')
        credentials.chmod(0o600)
PY
chown -R edge-switch:edge-switch /var/lib/edge-switch
chmod 755 /opt/edge-switch /opt/edge-switch/python
install -m 644 "$root/backend/edge-switch.service" /etc/systemd/system/edge-switch.service
systemctl daemon-reload
systemctl enable edge-switch.service
systemctl restart edge-switch.service
attempt=0
until curl --fail --silent http://127.0.0.1:8090/health; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 20 ]; then
        systemctl status edge-switch.service --no-pager
        exit 1
    fi
    sleep 1
done
printf '\n'
systemctl is-enabled edge-switch.service
systemctl is-active edge-switch.service
