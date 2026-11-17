from contextlib import contextmanager
from pathlib import Path
import sqlite3


class Database:
    def __init__(self, path: str):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=15)
        try:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript(Path(__file__).with_name('schema.sql').read_text(encoding='utf-8'))
            for table in ('devices', 'oidc_logins'):
                columns = {row[1] for row in db.execute(f'PRAGMA table_info({table})')}
                if 'client_key' not in columns:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN client_key TEXT NOT NULL DEFAULT ''")
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS device_client ON devices(user_id,client_key) WHERE client_key!=''")
            db.execute('INSERT OR IGNORE INTO schema_versions VALUES (2)')
            columns = {row[1] for row in db.execute('PRAGMA table_info(model_routes)')}
            if 'use_platform_proxy' not in columns:
                db.execute('ALTER TABLE model_routes ADD COLUMN use_platform_proxy INTEGER NOT NULL DEFAULT 0')
            if 'pricing' not in columns:
                db.execute('ALTER TABLE model_routes ADD COLUMN pricing TEXT')
            db.commit()
        finally:
            db.close()

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA synchronous=FULL')
        try:
            # Serialize read-modify-write operations across workers, including payment grants.
            db.execute('BEGIN IMMEDIATE')
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()
