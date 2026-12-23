# ripterest

download pinterest images one at a time or save a batch to a folder.

## install

click **Code → Download ZIP** on github and extract the archive. if you cloned the repo, use that folder instead.

### chrome

1. open `chrome://extensions` and turn on **developer mode**.
2. click **load unpacked** and select the `extension/` folder inside ripterest.

keep that folder in place. chrome loads the extension directly from it.

### firefox 140+

1. open a terminal in the ripterest folder and run `python3 tools/build.py`.
2. open `about:debugging#/runtime/this-firefox`.
3. click **load temporary add-on** and select `dist/firefox/manifest.json`.

repeat steps 2 and 3 after restarting firefox. permanent installation requires a mozilla-signed xpi.

## download images

- **one pin** — open the pin and click **download** next to the share button.
- **multiple pins** — open a board, search or feed and click ripterest in the browser toolbar. choose **load more images** if needed, select the images and click **download selected**.

downloads continue when you close the popup. look for the `ripterest/` folder inside your browser’s downloads folder.

## development

github actions runs only `npm run check` on pushes and pull requests. run `npm test` locally for regression tests.

[local packaging instructions](BUILD.md) · [license](LICENSE)
