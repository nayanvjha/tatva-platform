# App link association files (P8.4-06): BLOCKED

These are templates, not served. They live outside `public/` on purpose: serving them before the
identities exist would claim links the apps cannot open (D-P8-48, MVP-D-117).

| File | Served at | Blocked on |
|---|---|---|
| `apple-app-site-association.json` | `https://<public host>/.well-known/apple-app-site-association` (no extension, `Content-Type: application/json`) | Apple Developer membership active for team `7577QZ45L3`, the production bundle `in.tatva.app`, and the public domain |
| `assetlinks.json` | `https://<public host>/.well-known/assetlinks.json` | The release signing key's SHA-256 fingerprint (EAS credentials), the package `in.tatva.app`, and the public domain |

## To enable

1. Confirm the public domain and set `PUBLIC_HOST` and `PUBLIC_WEB_URL` for production.
2. iOS: once the team id is active, add `associatedDomains: ['applinks:<public host>']` to the
   production iOS config in `apps/mobile/app.config.ts` and rebuild with EAS.
3. Android: read the release key fingerprint from EAS credentials, put it in `assetlinks.json`,
   and add an `intentFilters` entry (`autoVerify: true`, `https`, the public host,
   `pathPrefix: /professionals`) to the production Android config; rebuild.
4. Copy both files to `apps/web/public/.well-known/` (the AASA without the `.json` extension) and
   add `.well-known` to the proxy matcher's exclusions so they are served as static files.
5. Check with Apple's `https://app-site-association.cdn-apple.com/a/v1/<host>` and Google's
   Digital Asset Links tester, then open a profile link on a phone.

Until then `tatva://professionals/{slug}` and the web paths open the app through the custom
scheme only (D-P8-103).
