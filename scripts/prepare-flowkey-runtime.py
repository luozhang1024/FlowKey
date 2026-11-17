"""Stage the pinned native Codex distribution for offline Windows installation.

No customer-side npm, Node.js, PATH modifications or GitHub downloads are needed.
Run on the build machine with --source pointing at the official npm native vendor directory.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

VERSION = '0.152.1'
ROOT = Path(__file__).resolve().parents[1]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    args = parser.parse_args()
    source = args.source.resolve()
    required = ['bin/codex.exe', 'bin/codex-code-mode-host.exe', 'codex-path/rg.exe',
                'codex-resources/codex-command-runner.exe', 'codex-resources/codex-windows-sandbox-setup.exe']
    for name in required:
        if not (source / name).is_file():
            raise SystemExit('Missing official runtime file: ' + name)
    version = subprocess.check_output([str(source / 'bin/codex.exe'), '--version'], text=True).strip()
    if version != 'codex-cli ' + VERSION:
        raise SystemExit('Unexpected Codex version: ' + version)
    destination = ROOT / 'build/flowkey-runtime'
    destination.mkdir(parents=True, exist_ok=True)
    files = []
    for name in required:
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source / name, target)
        files.append({'path': name, 'sha256': hashlib.sha256(target.read_bytes()).hexdigest()})
    (destination / 'manifest.json').write_text(json.dumps({'version': VERSION, 'platform': 'windows-x64', 'files': files}, indent=2), encoding='utf-8')
    print('Offline native Codex runtime staged:', version, '| files:', len(files))

if __name__ == '__main__':
    main()
