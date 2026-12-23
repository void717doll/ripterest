"""check a linux package extracted to the directory supplied as argument."""

import json
import sys
from pathlib import Path
from zipfile import ZipFile


root = Path(sys.argv[1])
share = root / "usr/share"
version = json.loads(Path("extension/manifest.json").read_text())["version"]
config, = (share / "google-chrome/extensions").glob("*.json")
metadata = json.loads(config.read_text())
assert metadata["external_version"] == version
crx = root / Path(metadata["external_crx"]).relative_to("/")
assert crx.read_bytes()[:8] == b"Cr24\x03\x00\x00\x00"
with ZipFile(crx) as archive:
    assert json.loads(archive.read("manifest.json"))["version"] == version

if len(sys.argv) == 3 and Path(sys.argv[2]).suffix == ".xpi":
    assert not (share / "ripterest/firefox").exists()
    xpi, = (share / "mozilla/extensions").glob("*/ripterest@local.extension.xpi")
    assert xpi.read_bytes() == Path(sys.argv[2]).read_bytes()
else:
    firefox = share / "ripterest/firefox/manifest.json"
    assert firefox.read_bytes() == Path("dist/firefox/manifest.json").read_bytes()

for path in root.rglob("*"):
    assert path.suffix != ".pem"
    assert not path.stat().st_mode & 0o022, path
