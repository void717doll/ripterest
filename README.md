# ripterest

a small chrome/firefox extension for downloading pinterest images individually or in batches, organized into named folders.

## linux packages

download one package from [github releases](https://github.com/void717doll/ripterest/releases) or build it locally. run the matching command in the download directory, then fully restart the browser.

- debian or ubuntu — `sudo apt install ./ripterest_0.4.2-1_all.deb`
- fedora — `sudo dnf install ./ripterest-0.4.2-1.noarch.rpm`

**chrome** picks up the [local extension](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions#linux) at startup. approve it if prompted. this applies to native google chrome installations.

**firefox 140+** requires [mozilla signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) for permanent installs. the default package includes a temporary build. open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `/usr/share/ripterest/firefox/manifest.json` after each restart.

### build linux packages

requires npm, python 3, openssl, chrome or chromium, and the package tools for your target. use `dpkg-deb` for deb and `rpmbuild` for rpm. set `CHROME` to the browser executable if needed.

```sh
npm run build:linux -- --format deb
npm run build:linux -- --format rpm
```

omit `--format` to build both. keep `.keys/chrome.pem` private and back it up. reuse it for upgrades to preserve the chrome extension id.

for permanent firefox installs, submit `dist/ripterest-firefox.zip` for unlisted signing. no public listing is needed. rebuild with the returned file using `npm run build:linux -- --xpi /path/to/signed.xpi`. the builder checks the id, version and signature file. firefox verifies the signature. on builds that don't discover system extensions, use **Install Add-on From File** in `about:addons` and select `/usr/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/ripterest@local.extension.xpi`.

remove with `sudo apt remove ripterest` or `sudo dnf remove ripterest`. remove any manually installed copy in the browser too.

## install from source

requires python 3 to package. node 16+ is only needed for development checks. no dependencies or package installation needed.

```sh
python3 tools/build.py
```

- **chrome:** open `chrome://extensions`, enable developer mode, choose **Load unpacked**, and select `dist/chrome/`.
- **firefox 140+:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `dist/firefox/manifest.json`. temporary installations disappear when firefox closes. permanent installation requires mozilla signing.

browser packages are also generated at `dist/ripterest-chrome.zip` and `dist/ripterest-firefox.zip`. these are unsigned development packages, not store releases.

## use

1. open a pinterest board, search, or feed, then open ripterest from the extension toolbar.
2. the loaded images appear automatically. use the scan button after scrolling yourself.
3. choose **load more** to collect while scrolling automatically. stop whenever enough images have loaded; collection also stops at the page end or after 200 steps.
4. choose a separate folder for each page, or enter a custom folder name. the popup shows the destination under your browser's downloads directory.
5. select individual images or select all, then download. filenames use image descriptions and pin ids where available.
6. downloads continue after the popup closes. reopen it for progress or to cancel the remaining batch.

once every selected image has finished saving, the download button becomes disabled and reads **downloaded selected**. selecting unsaved images or changing the destination folder enables it again. failed or cancelled downloads remain available to retry.

the toolbar icon shows the number of downloads remaining, then a green check when the batch finishes. an orange `!` means files failed or were cancelled. hover over the icon for the exact saved/total count. this updates while the popup is closed and is restored after a browser restart.

completed downloads are remembered by image and destination folder, including earlier batches. the popup waits for that saved state before enabling its download button. up to 10,000 completed image/folder pairs are kept locally; this records successful saves, without monitoring files deleted or moved afterward.

## individual downloads and folders

open a pin to use the visible **download** button next to its share/menu controls. it queues the main pin image, tries the original size, and falls back to the largest discovered version. related images remain available in the batch popup. the page button uses the same folder preference as the popup.

**separate folder for each page** is the default: `downloads/ripterest/<page-title>-<page-id>/`. the page id keeps similarly named boards or pins separate. tracking parameters do not create new folders. choose **use a folder name** for a shared destination such as `downloads/ripterest/inspiration/`. invalid filename characters are replaced automatically, and duplicate filenames are kept with unique names.

folder names are relative to the browser's downloads directory; this extension cannot select an arbitrary absolute path. change the browser's downloads directory to use another drive or location. see the [browser download api](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/download).

minimal mode has been removed, including its page styling, video restrictions, tracking rules, and request-blocking permission. after updating, reload ripterest at `about:debugging#/runtime/this-firefox`, then reload existing pinterest tabs to clear the old page changes and display the new button.

## limits and privacy

- collects images exposed by the page, including images retained as the feed scrolls. infinite feeds have no fixed “entire page”; previously unseen images above the starting position require scrolling there first.
- original-resolution urls are tried first. unavailable originals fall back to the largest discovered version. avatars and images smaller than 100 × 80 are skipped.
- pinterest can still require authentication or withhold images. selectors for the pin image and action bar can change when pinterest updates its pages.
- no server, analytics, account credentials, or pinterest api token. collection stays in the tab; queue state and folder preferences stay in local extension storage. previews and downloads contact pinterest's image servers.
- the browser's “ask where to save each file” preference may still cause prompts. failed files are counted in the popup.

## development

```sh
npm run check
npm test
npm run build
```

### github builds and releases

pushes, pull requests and manual runs of `build` produce one downloadable artifact with both browser zips, deb, rpm and `SHA256SUMS`. without a saved key, each build generates a new chrome extension id. chrome treats it as a separate extension and keeps its settings separate.

1. optionally, for a stable chrome id across releases, save the original private key as the repository actions secret `CHROME_PEM` with `gh secret set CHROME_PEM < .keys/chrome.pem`. restrict creation of `v*` tags to trusted maintainers.
2. push the tested commit to github. check that the manifest and package versions match.
3. tag that commit and push the tag.

```sh
tag="v$(node -p "require('./package.json').version")"
git tag "$tag"
git push origin "$tag"
```

the tag build requires a matching version. after checks pass, it publishes the four downloads and checksums to github releases. firefox remains unsigned. verify all four downloaded files with `sha256sum -c SHA256SUMS`.

shared plain javascript lives in `extension/`. `tools/build.py` creates separate manifests for chrome's service worker and firefox's background script. see the [background manifest documentation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background) and [downloads api](https://developer.chrome.com/docs/extensions/reference/api/downloads).

the generated logo master is `artwork/ripterest.png`; toolbar icons are exported at 16, 32, 48, and 128 pixels in `extension/icons/` and used in both manifests and the popup.

tests use mocked extension apis and a small dom fixture. before release, check an actual pinterest feed in both browsers: scroll collection, original/fallback downloads, popup closure, cancellation, navigation, folder selection, and the inline download button. automated checks do not prove compatibility with live pinterest.

## license

licensed under the [MIT License](LICENSE).
