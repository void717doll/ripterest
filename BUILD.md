# build

run `npm run check && npm test && npm run build` with node 22 and python 3. the unsigned browser builds are in `dist/`.

## publish a signed release

1. generate [mozilla api credentials](https://addons.mozilla.org/developers/addon/api/key/).
2. in [github actions secrets](https://github.com/void717doll/ripterest/settings/secrets/actions), add the issuer as `WEB_EXT_API_KEY` and the secret as `WEB_EXT_API_SECRET`. optionally add the contents of `.keys/chrome.pem` as `CHROME_PEM` to preserve the chrome extension id across releases.
3. push the tested commit and its matching version tag.

```sh
git push origin main
tag="v$(node -p "require('./package.json').version")"
git tag "$tag"
git push origin "$tag"
```

tag builds submit the firefox extension for [unlisted signing](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/#web-ext-sign). the workflow checks that both linux packages contain the exact xpi before publishing it alongside the deb, rpm, chrome zip and checksums. signing failures stop publication. branch and pull request builds stay unsigned.

## package locally

download the signed xpi for the same version. install chrome or chromium, openssl, `dpkg-deb` and `rpmbuild`. run the following from the project root.

```sh
npm run build:linux -- --xpi ~/Downloads/ripterest-firefox.xpi
```

add `--format deb` or `--format rpm` to build just one package. keep `.keys/chrome.pem` private and backed up.
