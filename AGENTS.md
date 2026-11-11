# Repository Guidelines

## project structure

`extension/` contains the shared browser extension: `popup.html`, `popup.css`, and `popup.js` provide the controls; `content.js` collects images; `cleanup.js` hides page distractions; `background.js` manages downloads. `extension/manifest.json` is the chrome manifest. `tools/build.py` generates chrome and firefox packages in `dist/`. `tests/run.js` contains dependency-free regression checks. generated packages are ignored by git.

## development commands

- `npm run check`: check javascript syntax without running extension code.
- `npm test`: run collector and download regression checks with mocked browser apis.
- `npm run build`: create unpacked browser directories and zip packages using python 3.

use node 16+ and python 3. no dependency installation is required. load `dist/chrome/` through chrome's extensions page; load `dist/firefox/manifest.json` as a temporary firefox add-on. see `README.md` for installation steps.

## coding style

use plain javascript, html, and css with two-space indentation. match nearby quote and naming conventions. use camelCase for javascript names and descriptive dot-separated message types such as `collector.scan`. keep user-facing copy, comments, and commit messages lowercase. avoid frameworks, remote scripts, unnecessary permissions, and unrelated rewrites.

## testing

add regression cases in `tests/run.js` for changed collection or queue behavior. cover invalid urls, duplicates, fallback downloads, cancellation, and page navigation where relevant. no numerical coverage threshold is configured. manually check both browsers for changes affecting extension apis or pinterest selectors; distinguish mocked results from live verification.

## commits and pull requests

no existing commit history establishes a convention. use short, lowercase imperative messages, such as `fix fallback download handling`. stage only intended implementation files and inspect the staged diff. pull requests should describe the behavior, checks run, limitations, and related issues. include screenshots for visible popup changes. exclude generated packages, local browser profiles, and credentials.
