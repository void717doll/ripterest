# ripterest

download a single pinterest image or save several pins to a folder.

## firefox 140+

1. open [releases](https://github.com/void717doll/ripterest/releases) in firefox and click `ripterest-firefox.xpi`.
2. click **add**. if firefox saves the file, open `about:addons`, click the gear, choose **install add-on from file** and select the xpi.

the signed xpi stays installed after a restart. older releases with only a firefox zip are temporary builds.

## linux

download the deb or rpm from the same release. open a terminal in the download folder and run the command for your system.

**debian and ubuntu**

```sh
sudo apt install ./ripterest_0.4.3-1_all.deb
```

**fedora**

```sh
sudo dnf install ./ripterest-0.4.3-1.noarch.rpm
```

restart the browser. in google chrome, approve ripterest if prompted. in firefox, check `about:addons`. if ripterest is missing, use **install add-on from file** and paste this path to the bundled copy.

```text
/usr/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/ripterest@local.extension.xpi
```

## chrome on other systems

extract `ripterest-chrome.zip` somewhere permanent. open `chrome://extensions`, enable **developer mode**, click **load unpacked** and select the extracted folder.

## download pins

- on a pin, click **download** next to the share button.
- on a board, open ripterest in the toolbar. click **load more** to scroll for more pins, select images and click **download selected**.

files go under `Downloads/ripterest/` by default. closing the popup keeps downloads running. ripterest saves folder preferences and download history locally.

[build and release instructions](BUILD.md) · [license](LICENSE)
