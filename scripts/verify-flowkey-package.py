"""Verify the actual installer script, binary-only release and hashes after a FlowKey build."""
import hashlib
import json
from pathlib import Path
import re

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

    public = output / "gitee-release"
    expected = {f"FlowKey_{version}_x64-setup.exe", "SHA256SUMS.txt", "RELEASE-NOTES.md", "PUBLISH-GUIDE.md"}
    assert {p.name for p in public.iterdir()} == expected, "Unexpected public release files"
    assert not list(output.rglob("*.zip")), "Release output must not contain source archives"
    assert (public / "RELEASE-NOTES.md").read_bytes() == (ROOT / f"docs/release-notes-v{version}.md").read_bytes()

    installer = output / f"FlowKey_{version}_x64-setup.exe"
    assert installer.read_bytes()[:2] == b"MZ"
    assert (public / installer.name).read_bytes() == installer.read_bytes()
    for directory in (output, public):
        lines = (directory / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
        assert len(lines) == 1
        digest, name = lines[0].split("  ", 1)
        assert name == installer.name
        assert hashlib.sha256((directory / name).read_bytes()).hexdigest() == digest, name
    print(f"FlowKey {version}: installer agreement disabled; binary-only release and SHA-256 verified.")


if __name__ == "__main__":
    main()
