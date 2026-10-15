# TestFlight (iOS)

## Staging app on TestFlight (15 Oct 2026)

The `testflight` profile builds "Tatva (staging)" (`in.tatva.app.staging`) against Railway staging. Sign in with a number from `OTP_TEST_NUMBERS` and the code in `OTP_TEST_CODE` (Railway `api` variables; read them with `railway variables -s api --kv`), D-P0-01.

Run once the Apple Developer membership is active (EAS asks for your Apple ID, password and two-factor code; the agent never handles them):

```bash
cd apps/mobile
EAS_PROJECT_ID=568055cd-fd89-41f5-9ff1-a53900730f8a eas build --platform ios --profile testflight --auto-submit-with-profile testflight
```

JavaScript-only changes after that: `eas update --channel preview --environment preview`.

---


What is ready in the repository and what needs the founder. Status 3 October 2026.

## Ready

| Item | State |
|---|---|
| EAS project | `@nayanvjha/tatva` (`EAS_PROJECT_ID` in EAS and GitHub variables) |
| Build profile | `production` in `apps/mobile/eas.json`: store distribution, build number managed by EAS (`appVersionSource: remote`, `autoIncrement`) |
| Submit profile | `submit.production.ios` in `eas.json` (values are asked by `eas submit` or come from App Store Connect; nothing committed) |
| App identity | Name "Tatva", bundle id `in.tatva.app` (D-P1-21 REVIEW), version 0.1.0 |
| Icon | 1024 x 1024, opaque (no alpha), from the brand symbol (D-P2-04: a vector master is still wanted for store artwork) |
| Export compliance | `ITSAppUsesNonExemptEncryption: false` (standard HTTPS only), so TestFlight asks no encryption questions |
| Release JavaScript | `expo export --platform ios` with `APP_ENV=production` builds (Hermes bytecode, 7.6 MB, 3 Oct 2026); release builds refuse a non-HTTPS API |
| Device APIs | Web Crypto installed from `expo-crypto` (required on device; fixed 2 Oct 2026) |

## Needs the founder (in this order)

1. **Apple Developer Program enrolment** (organisation, with D-U-N-S number). TestFlight needs an active membership.
2. **A public HTTPS API for the build to talk to.** A TestFlight build cannot reach a laptop. Staging on AWS (P1-PROMPT-11 to 13) provides it. Without it the app opens to "We can't reach Tatva".
3. **Set the API address for production builds** (once staging exists):
   ```bash
   cd apps/mobile
   eas env:create --name EXPO_PUBLIC_API_BASE_URL --value https://<staging public host>/api/v1 --environment production --visibility plaintext
   ```
4. **Build and send to TestFlight.** Run these yourself: EAS asks for your Apple ID, password and two-factor code and then creates the App Store Connect app record, the distribution certificate and the provisioning profile, which EAS stores. The agent never handles Apple credentials.
   ```bash
   cd apps/mobile
   EAS_PROJECT_ID=568055cd-fd89-41f5-9ff1-a53900730f8a eas build --platform ios --profile production --auto-submit
   ```
5. In App Store Connect, add internal testers (up to 100, no review needed) under TestFlight. External testers need Beta App Review and a privacy policy URL (counsel copy, MVP-D-032).

## Before external testers or the store

- Privacy policy URL and the App Privacy answers (SRS §28 data inventory).
- Final bundle id and app name (D-P1-21).
- A vector logo for store artwork (D-P2-04).
- Move the EAS project to an organisation account (D-P1-32).
