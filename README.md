# ripterest

download a single pinterest image or save several pins to a folder.

## firefox 140+

run `npm run build` from the project folder. the firefox zip is in `dist/`.

- **zip** — open `about:debugging#/runtime/this-firefox`, click **load temporary add-on** and select `ripterest-firefox.zip`. repeat after restarting firefox.
- **signed xpi** — open `about:addons`, click the gear, choose **install add-on from file** and select `ripterest-firefox.xpi`. it stays installed after a restart.

## linux

[build the linux packages](BUILD.md), then run the matching command from `dist/`.

**debian and ubuntu**

```sh
sudo apt install ./ripterest_0.4.5-1_all.deb
```

**fedora**

```sh
sudo dnf install ./ripterest-0.4.5-1.noarch.rpm
```

restart the browser. in google chrome, approve ripterest if prompted. for firefox, follow the steps above using the bundled file for your package.

- default package — select `/usr/share/ripterest/firefox/manifest.json` as the temporary add-on.
- package built with `--xpi` — if ripterest is missing from `about:addons`, install this file:

```text
/usr/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/ripterest@local.extension.xpi
```

## chrome on other systems

run `npm run build`. open `chrome://extensions`, enable **developer mode**, click **load unpacked** and select `dist/chrome/`.

## download pins

- on a pin, click **download** next to the share button.
- on a board, open ripterest in the toolbar. click **load more** to scroll for more pins, select images and click **download selected**.

files go under `Downloads/ripterest/` by default. closing the popup keeps downloads running. ripterest saves folder preferences and download history locally.

[local packaging](BUILD.md) · [license](LICENSE)
