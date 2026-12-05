# `@fruit/app-sdk`

Helpers for Fruit.work apps (fruit-pdf first):

- `@fruit/app-sdk`: server helpers for app workers. Read a bearer, recognise an `fwa_` app token, call a core worker over a service binding with core's error envelope.
- `@fruit/app-sdk/ui`: the console's design tokens (`lightTokens`, `darkTokens`, `themeCss()`), so app pages match the console.
- `@fruit/app-sdk/host`: the JS side of the `fruit-host` crate. The postMessage protocol between the console and an app's editor page.

Released with `@fruit/contracts` and `@fruit/sdk` on `contracts-v*` tags (see `.github/workflows/release-contracts.yml`). Apps pin the tarball URL and its integrity. `@fruit/contracts` is a peer dependency: install it from the same release.
