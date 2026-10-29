# Google Play: store listing, Data safety and policy checks

Drafted 29 Oct 2026 from the code in this repository. Nothing here has been submitted. Every answer is the founder's declaration to Google, so read each line against the live app before you tick it. Items marked CONFIRM could not be settled from the code alone.

## 1. App details (Create app screen)

| Field | Value |
|---|---|
| App name | Tatva |
| Package name | `in.tatva.app` (permanent once created; matches the production build in `apps/mobile/app.config.ts`) |
| Default language | English (India), en-IN |
| App or game | App |
| Free or paid | Free |

## 2. Links Google asks for

| Field | URL | State |
|---|---|---|
| Privacy policy | https://tatvaenvironment.com/legal/privacy | Live, but marked Draft: counsel must write it before launch |
| Account deletion (web) | https://tatvaenvironment.com/legal/delete-account | Live 29 Oct. Needs the real contact email (see CONFIRM 1) |
| Contact email for the listing | CONFIRM 1 | Not in the repository; the site still shows `[contact email]` |
| Website | https://tatvaenvironment.com | Live |

CONFIRM 1: give one working support email. It goes on the Play listing and in the "Without the app" section of the deletion page (`brand.contact` in `tatva-website/src/content/site.ts`). Google tests that the deletion route works.

## 3. Store listing text

Facts below come from what the app does today (verified professionals, enquiries and messaging, boards and moodboards, notifications). AI design is not switched on, so it is not claimed. No payment or protection claims: counsel has not confirmed the structure, and the project rules ban the word "escrow" (D-001).

Short description (80 characters at most):

> Find verified home professionals in Gurugram and plan your home on boards.

Full description:

> Tatva helps you find the right people for your home in Gurugram and keep your ideas in one place.
>
> Find verified professionals
> Browse professionals whose identity and business details have been checked by our team. See their real work, then write to them from their profile.
>
> Keep every conversation in the app
> Send an enquiry with context, share a board, and reply in one thread. Your phone number is never shown to other members.
>
> Plan on boards
> Collect ideas, photos and references on a board and share it with the person you are working with.
>
> You stay in control
> Block or report anyone from a conversation or a profile. Delete your account from the app at any time.
>
> For professionals
> Create a profile, add your portfolio, submit your documents once, and be found by homeowners nearby.
>
> Tatva is the platform. Professionals do the work and are responsible for it.

Category: House and Home. Tags: interior design, home services. CONFIRM 2: edit "boards" and "professionals nearby" to match what the shipped build really shows; the Shop and AI design should be added to the text only when they are live in that build.

## 4. Data safety form

Principles used: a data type is "collected" if the app sends it off the phone. Sentry is a service provider acting for Tatva, so crash data sent to it is collected but not "shared". Nothing is sold. No advertising SDK is present (`apps/mobile/package.json`: the only third-party SDK is `@sentry/react-native`, with `sendDefaultPii: false`, no screenshots, no traces).

Does the app collect or share data? Yes collected. Is all data encrypted in transit? Yes (HTTPS). Can users request deletion? Yes (in the app and at the web URL above).

| Play category and type | Collected | Shared | Optional | Purpose |
|---|---|---|---|---|
| Personal info: Name | Yes | No | No | App functionality, account management |
| Personal info: Phone number | Yes | No | No | Account management (sign-in code), app functionality |
| Personal info: Email address | Yes | No | Yes | Account management, verification contact. CONFIRM 3 |
| Photos and videos: Photos | Yes | No | Yes | App functionality (profile image, portfolio, boards) |
| Messages: Other in-app messages | Yes | No | No | App functionality |
| Files and docs: Files and docs | Yes | No | Yes (professionals only) | Verification documents, only the verification team can open them |
| App activity: App interactions | Yes | No | No | Analytics, app functionality (first-party events) |
| App info and performance: Crash logs, Diagnostics | Yes | No | No | Analytics (Sentry), app functionality |
| Device or other IDs: installation ID, push token | Yes | No | No | App functionality (notifications), analytics |

Not collected: precise or approximate device location (the app has no location permission; the area a user chooses is typed or picked), contacts, calendar, microphone or audio, financial info, health info, web browsing history, advertising ID.

CONFIRM 3: the account has an email field and the deletion flow mentions a verified email. If the app lets any member add an email, keep the row. If not, remove it.
CONFIRM 4: the chosen area and pincode are self-entered, not device location. Declaring them as "Address" under Personal info is the cautious choice; confirm with counsel's data inventory.
CONFIRM 5: when payments, AI design photo processing or in-app purchases ship, this form must be updated before that build is released.

## 5. Other console declarations

| Declaration | Answer | Basis |
|---|---|---|
| Target audience | 18 and over | Hiring professionals and messaging strangers; no child-directed content |
| Ads | No | No ad SDK |
| Content rating | Complete the questionnaire: user-generated content, messaging between users, no violence, no gambling | |
| Government apps | No | |
| Financial features | None declared | No payments in this build. Revisit when payments ship |
| News app, health app | No | |
| App access (test login) | Give one test number (for example 9000000010) and the fixed test code | Sign-in is by SMS code and no SMS provider is live yet. Staging has 10 test numbers, 9000000001 to 9000000010, that take the fixed code in the Railway variable `OTP_TEST_CODE` (D-P0-01; refused in production). The internal test build (`android-internal` profile) points at staging, so the same numbers work in it |

## 6. Policy points checked against the code

| Policy point | Result | Evidence |
|---|---|---|
| Privacy policy link | Present, draft | `/legal/privacy` |
| In-app account deletion | Pass | `apps/mobile/src/app/account/delete.tsx`, 14-day grace |
| Web account deletion URL | Pass, needs email | `/legal/delete-account` |
| Report and block in messaging | Pass | `components/messaging/ConversationScreen.tsx`: report a message (`target_type: 'message'`), report or block the person, via `safety/useBlockReport` |
| Report on profiles | Pass | `professionals/[slug]/index.tsx` |
| Blocked list | Pass | `account/blocked.tsx` |
| Permissions minimal | Pass | Internet, network state; storage blocked; camera and photos requested at use |
| No ads or tracking SDK | Pass | `package.json` |
| Crash reporting data | Pass | `sendDefaultPii: false`, no screenshots, no traces |
| Moderation of user content | Pass in code | Portfolio images have a moderation status. Counsel should confirm the takedown process |
| Closed testing | Open | New personal developer accounts need 12 testers for 14 days before production |

## 7. Open items for the founder

1. Provide the support email (CONFIRM 1).
2. Counsel to finish the privacy policy and grievance officer text; the legal pages still carry a Draft banner and bracketed gaps.
3. Before a production build: a reviewer sign-in route that works without the staging test numbers.
4. Confirm the listing text and the email and area rows (CONFIRM 2 to 4).
5. Recruit 12 closed testers.
