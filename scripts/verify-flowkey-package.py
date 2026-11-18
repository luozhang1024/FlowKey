"""Verify the actual installer script, archive and hashes after a FlowKey build."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    output = ROOT / "dist/flowkey" / ("v" + version)
    config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    assert config["productName"] == "FlowKey" and config["version"] == version
    assert not config["bundle"].get("licenseFile"), "Installer must not show the old agreement"

    script = (ROOT / "src-tauri/target/release/nsis/x64/installer.nsi").read_text(encoding="utf-8")
    assert re.search(r'^!define LICENSE ""\s*$', script, re.MULTILINE), "License page remains enabled"
    assert f'!define VERSION "{version}"' in script
    assert '"FlowKey"' in script and "Edge Switch" not in script
    assert '"${LICENSE}" != ""' in script, "NSIS must omit the license page when LICENSE is empty"
    for resource in ("cc-switch-MIT", "AGPL-3.0-community", "vscode-icons-MIT", "LobeHub-Icons"):
        assert resource not in script, resource

    archive = output / f"FlowKey-{version}-source.zip"
    obsolete = ("backend/", "workbench/", "src/frontend/", "src/admin/", "src/shared/", "remote_repair.py", "repair.py", "start_workbench.py", "src-tauri/src/agent_rpc.py")
    with zipfile.ZipFile(archive) as zipped:
        prefix = f"FlowKey-{version}/"
        assert not any(name.removeprefix(prefix).startswith(obsolete) for name in zipped.namelist())
        for name in ("package.json", "src-tauri/tauri.conf.json", "src-tauri/src/lib.rs", "scripts/verify_chat_fixture.py"):
            expected = subprocess.check_output(["git", "show", "HEAD:" + name], cwd=ROOT)
            assert zipped.read(prefix + name) == expected, name

    installer = output / f"FlowKey_{version}_x64-setup.exe"
    assert installer.read_bytes()[:2] == b"MZ"
    for line in (output / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines():
        digest, name = line.split("  ", 1)
        assert hashlib.sha256((output / name).read_bytes()).hexdigest() == digest, name
    print(f"FlowKey {version}: installer agreement disabled; obsolete modules absent; source and SHA-256 verified.")


if __name__ == "__main__":
    main()
