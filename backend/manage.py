"""Local operations only: bootstrap admin, promote OIDC identity, consistent SQLite backup."""
import argparse
import getpass
import sqlite3
from pathlib import Path
from .config import Settings
from .db import Database
from .security import hash_password, now, uid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    create = sub.add_parser('create-admin')
    create.add_argument('email')
    promote = sub.add_parser('promote')
    promote.add_argument('user_id', help='Exact user ID after the first OIDC login; email is not an identity key.')
    backup = sub.add_parser('backup')
    backup.add_argument('destination')
    args = parser.parse_args()
    settings = Settings()
    database = Database(settings.database)
    if args.command == 'create-admin':
        if not settings.local_auth:
            parser.error('EDGE_LOCAL_AUTH=true is required for a local trial administrator')
        password = getpass.getpass('Password (at least 12 characters): ')
        if len(password) < 12 or password != getpass.getpass('Repeat password: '):
            parser.error('Passwords must match and contain at least 12 characters')
        with database.connect() as db:
            email = args.email.strip().lower()
            db.execute('INSERT INTO users VALUES (?,?,?,?,?,?)',
                       (uid(), 'local:' + email, email, hash_password(password), 'admin', now()))
    elif args.command == 'promote':
        with database.connect() as db:
            if not db.execute("UPDATE users SET role='admin' WHERE id=?", (args.user_id,)).rowcount:
                parser.error('User does not exist')
    else:
        target = Path(args.destination).resolve()
        if target == Path(settings.database).resolve() or target.exists():
            parser.error('Backup must use a new file, different from the live database')
        target.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(settings.database) as source, sqlite3.connect(target) as destination:
            source.backup(destination)
            if destination.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('Backup integrity check failed')
    print('Operation completed.')


if __name__ == '__main__':
    main()
