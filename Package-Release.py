"""Assemble reviewable local release assets; never publish or create Git tags."""
import hashlib
from pathlib import Path
import re
import shutil
import zipfile

from workbench.release import VERSION

ROOT = Path(__file__).resolve().parent


def main():
    if not re.fullmatch(r'\d+\.\d+\.\d+', VERSION):
        raise ValueError('A three-part release version is required')
    output = ROOT / 'dist/release' / ('v' + VERSION)
    output.mkdir(parents=True, exist_ok=True)
    executable = ROOT / ('dist/current/EdgeSwitchEnterprise-' + VERSION + '.exe')
    setup = ROOT / ('dist/installer/EdgeSwitchEnterprise-Setup-' + VERSION + '.exe')
    if not executable.is_file() or not setup.is_file():
        raise FileNotFoundError('Build the executable and installer first')
    shutil.copy2(setup, output / setup.name)
    portable = output / ('EdgeSwitchEnterprise-' + VERSION + '-Windows-x64.zip')
    with zipfile.ZipFile(portable, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.write(executable, 'EdgeSwitchEnterprise.exe')
        for name in ('README.md', 'README.en.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'):
            archive.write(ROOT / name, name)
        # Keep relative documentation and asset links usable after extraction.
        for folder in ('docs', 'image'):
            for path in sorted((ROOT / folder).rglob('*')):
                if path.is_file():
                    archive.write(path, path.relative_to(ROOT).as_posix())
    # Proprietary source delivery requires a separate written agreement.
    assets = [output / setup.name, portable]
    checksums = []
    for path in assets:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        checksums.append(digest + '  ' + path.name)
        print(path.name, path.stat().st_size)
    (output / 'SHA256SUMS.txt').write_text('\n'.join(checksums) + '\n', encoding='ascii')
    print('Ready for review:', output)


if __name__ == '__main__':
    main()
