# build

run `npm run check && npm test && npm run build` with node 22 and python 3. the unsigned browser builds are in `dist/`.

## package locally

install chrome or chromium, openssl, `dpkg-deb` and `rpmbuild`. run the following from the project root.

```sh
npm run build:linux
```

add `-- --xpi path/to/signed.xpi` to bundle a signed copy of the same version. use `-- --format deb` or `-- --format rpm` to build just one package. keep `.keys/chrome.pem` private and backed up.
