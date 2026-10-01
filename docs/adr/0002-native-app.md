# ADR 0002: native app for members, web for public profiles and admin

Date: 1 October 2026. Status: accepted (founder decisions MVP-D-111, MVP-D-112, MVP-D-113).

## Decision

- Homeowners and professionals use one Expo / React Native app for Android and iOS (expo-router, Expo SDK 57, React Native 0.86). No member web app and no PWA.
- The web keeps server-rendered public profile pages for verified professionals and the staff admin console, served by one Next.js app split by host name.
- App sessions are opaque bearer tokens in the device keychain (expo-secure-store), hashed server-side in `sessions` (MVP-D-114); the admin keeps its cookie with TOTP.
- Builds, submissions and updates go through EAS with every value in EAS environment variables (MVP-D-116).

## Consequences

- Development builds (not Expo Go) are used from the first week so native modules and signing are proven early.
- Push is native (Expo Notifications, `devices` table, P11).
- The public web profile needs app links (P8) so shared links open the app.
- Store enrolment, privacy labels and review cycles are on the critical path (P0, P17).
