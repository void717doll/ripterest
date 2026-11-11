# ripterest

a small chrome/firefox extension for collecting pinterest images, downloading a selection, and browsing a quieter image feed.

## install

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
4. select individual images or select all, then download. files go into `ripterest/` inside your browser's downloads directory.
5. downloads continue after the popup closes. reopen it for progress or to cancel the remaining batch.

## minimal pinterest

enabled by default on supported pinterest domains. the **minimal pinterest** toggle:

- hides recognized signup overlays, sign-in banners, app upsells, marked promoted pins, shopping modules, and floating help/message/notification widgets. search, navigation, and image cards stay available.
- pauses videos, removes autoplay, and sets video preloading to none. browser-level rules also block media and known pinterest video-stream requests while enabled; video playback requires turning minimal mode off.
- blocks selected ad/analytics domains, pinterest's tag script, and facebook's tracking script when requested by pinterest pages. rules do not apply to unrelated websites or extension downloads.
- disables page animations, transitions, and pin shadows. cleanup starts at document load, with mutation processing limited to one scheduled pass every 250 ms.

turn the toggle off to restore hidden elements, video attributes, and scroll settings. dedicated login/signup/settings pages are excluded from visual cleanup. **reload the pinterest tab after changing the toggle** to apply network changes to already loaded resources. hiding a module does not stop all of its javascript; pinterest's main application still runs. no measured load-time improvement is claimed.

network blocking uses the browser's [declarative request rules](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/declarativeNetRequest). installation now requests request-blocking permission and access restricted to the supported pinterest domains. this is a focused list, not a full ad-blocking filter subscription.

after updating the files, click **Reload** for ripterest at `about:debugging#/runtime/this-firefox`, then reload pinterest. if firefox requests the new permissions, grant them for minimal mode to work.

## limits and privacy

- collects images exposed by the page, including images retained as the feed scrolls. infinite feeds have no fixed “entire page”; previously unseen images above the starting position require scrolling there first.
- original-resolution urls are tried first. unavailable originals fall back to the largest discovered version. avatars and images smaller than 100 × 80 are skipped.
- pinterest can still require authentication or withhold images. hiding a prompt cannot retrieve that content. selectors can change when pinterest updates its pages.
- no server, analytics, account credentials, or pinterest api token. collection stays in the tab; queue state and the cleanup setting stay in local extension storage. previews and downloads contact pinterest's image servers.
- the browser's “ask where to save each file” preference may still cause prompts. failed files are counted in the popup.

## development

```sh
npm run check
npm test
npm run build
```

shared plain javascript lives in `extension/`. `tools/build.py` creates separate manifests for chrome's service worker and firefox's background script. see the [background manifest documentation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background) and [downloads api](https://developer.chrome.com/docs/extensions/reference/api/downloads).

the generated logo master is `artwork/ripterest.png`; toolbar icons are exported at 16, 32, 48, and 128 pixels in `extension/icons/` and used in both manifests and the popup. the logo was made with the built-in imagegen tool; its generation prompts are in `artwork/logo-prompt.txt`.

tests use mocked extension apis and a small dom fixture. before release, check an actual pinterest feed in both browsers: scroll collection, original/fallback downloads, popup closure, cancellation, navigation, and cleanup on/off. automated checks do not prove compatibility with live pinterest.
