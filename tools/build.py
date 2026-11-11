import json
import shutil
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


root = Path(__file__).resolve().parent.parent
source = root / "extension"
manifest = json.loads((source / "manifest.json").read_text())

for browser in ("chrome", "firefox"):
    target = root / "dist" / browser
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(source, target)
    config = dict(manifest)
    if browser == "firefox":
        config.pop("minimum_chrome_version", None)
        config["background"] = {"scripts": ["cleanup-network.js", "background.js"]}
        config["browser_specific_settings"] = {
            "gecko": {
                "id": "ripterest@local.extension",
                "strict_min_version": "140.0",
                "data_collection_permissions": {"required": ["none"]},
            }
        }
    (target / "manifest.json").write_text(json.dumps(config, indent=2) + "\n")
    archive = root / "dist" / f"ripterest-{browser}.zip"
    with ZipFile(archive, "w", ZIP_DEFLATED) as bundle:
        for path in sorted(target.rglob("*")):
            if path.is_file():
                bundle.write(path, path.relative_to(target))
    print(f"built {target.relative_to(root)} and {archive.name}")
