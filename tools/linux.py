import argparse
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile


root = Path(__file__).resolve().parent.parent
dist = root / "dist"
manifest = json.loads((dist / "firefox/manifest.json").read_text())
version = manifest["version"]
addon_id = manifest["browser_specific_settings"]["gecko"]["id"]


def package_chrome(work, share):
    chrome = os.getenv("CHROME") or shutil.which("google-chrome") or "chromium"
    key = root / ".keys/chrome.pem"
    key.parent.mkdir(mode=0o700, exist_ok=True)
    if not key.exists():
        subprocess.run(["openssl", "genrsa", "-out", key, "2048"], check=True)
    public = subprocess.check_output(["openssl", "pkey", "-in", key, "-pubout", "-outform", "DER"])
    digest = hashlib.sha256(public).hexdigest()[:32]
    extension_id = digest.translate(str.maketrans("0123456789abcdef", "abcdefghijklmnop"))

    shutil.copytree(dist / "chrome", work / "chrome")
    subprocess.run([
        chrome, "--headless", f"--user-data-dir={work}/profile",
        f"--pack-extension={work}/chrome", f"--pack-extension-key={key}",
    ], check=True)
    crx = share / "ripterest/chrome.crx"
    crx.parent.mkdir(exist_ok=True)
    shutil.copyfile(work / "chrome.crx", crx)
    config = share / "google-chrome/extensions" / f"{extension_id}.json"
    config.parent.mkdir(parents=True)
    config.write_text(json.dumps({
        "external_crx": "/usr/share/ripterest/chrome.crx",
        "external_version": version,
    }, indent=2) + "\n")


def package_firefox(share, xpi):
    if not xpi:
        shutil.copytree(dist / "firefox", share / "ripterest/firefox")
        print("firefox temporary build only. pass --xpi for permanent installation.")
        return

    with ZipFile(xpi) as archive:
        config = json.loads(archive.read("manifest.json"))
        if config.get("version") != version or config.get("browser_specific_settings", {}).get("gecko", {}).get("id") != addon_id:
            raise SystemExit("firefox xpi must match the extension id and version")
        if "META-INF/mozilla.rsa" not in archive.namelist():
            raise SystemExit("missing mozilla signature in firefox xpi")
    directory = share / "mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"
    directory.mkdir(parents=True)
    shutil.copyfile(xpi, directory / f"{addon_id}.xpi")


def build_rpm(work):
    spec = work / "ripterest.spec"
    spec.write_text(f"""Name: ripterest
Version: {version}
Release: 1
Summary: download pinterest images in chrome and firefox
License: MIT
BuildArch: noarch

%description
Browser extension for downloading pinterest images into named folders.

%install
mkdir -p "%{{buildroot}}"
cp -a "%{{_topdir}}/payload/usr" "%{{buildroot}}/"

%files
%defattr(-,root,root,-)
/usr/share/ripterest
/usr/share/google-chrome/extensions/*.json
""")
    if (work / "payload/usr/share/mozilla").exists():
        with spec.open("a") as output:
            output.write("/usr/share/mozilla/extensions/*/*.xpi\n")
    subprocess.run(["rpmbuild", "-bb", "--define", f"_topdir {work}", spec], check=True)
    shutil.copyfile(next((work / "RPMS/noarch").glob("*.rpm")), dist / f"ripterest-{version}-1.noarch.rpm")


def build_deb(payload):
    control = payload / "DEBIAN/control"
    control.parent.mkdir()
    control.write_text(f"""Package: ripterest
Version: {version}-1
Architecture: all
Maintainer: ripterest maintainers <ripterest@localhost>
Description: download pinterest images in chrome and firefox
""")
    subprocess.run(["dpkg-deb", "--root-owner-group", "--build", payload,
                    dist / f"ripterest_{version}-1_all.deb"], check=True)


parser = argparse.ArgumentParser()
parser.add_argument("--xpi", type=Path, help="mozilla-signed firefox extension")
parser.add_argument("--format", choices=["deb", "rpm", "both"], default="both")
args = parser.parse_args()
os.umask(0o022)
with TemporaryDirectory() as temp:
    work = Path(temp)
    payload = work / "payload"
    share = payload / "usr/share"
    share.mkdir(parents=True)
    package_firefox(share, args.xpi)
    package_chrome(work, share)
    shutil.copyfile(root / "LICENSE", share / "ripterest/LICENSE")
    for path in payload.rglob("*"):
        path.chmod(0o755 if path.is_dir() else 0o644)
    if args.format != "deb":
        build_rpm(work)
    if args.format != "rpm":
        build_deb(payload)
