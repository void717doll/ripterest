# build

run `npm run check && npm test && npm run build` with node 22 and python 3. the unsigned browser builds are in `dist/`.

## publish a release

no secrets required. push the tested commit and its matching version tag.

```sh
git push origin main
tag="v$(node -p "require('./package.json').version")"
git tag "$tag"
git push origin "$tag"
```

by default, releases include a temporary firefox zip, chrome zip, deb, rpm and checksums.

optional [actions secrets](https://github.com/void717doll/ripterest/settings/secrets/actions)

- set both `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` from [mozilla](https://addons.mozilla.org/developers/addon/api/key/) for unlisted signing. signed releases include the xpi separately and in both installers.
- set `CHROME_PEM` to the contents of `.keys/chrome.pem` to preserve the chrome extension id across releases.

## package locally

install chrome or chromium, openssl, `dpkg-deb` and `rpmbuild`. run the following from the project root.

```sh
npm run build:linux
```

add `-- --xpi path/to/signed.xpi` to bundle a signed copy of the same version. use `-- --format deb` or `-- --format rpm` to build just one package. keep `.keys/chrome.pem` private and backed up.
