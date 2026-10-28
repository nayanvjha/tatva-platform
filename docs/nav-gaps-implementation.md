# Navigation, Discover, messaging and Account gaps (28 Oct 2026)

Follows the app UI audit in `TATVA-DOCS/23-APP-UI-AUDIT` (03 and 04). Mobile only, no API or contract change. Shipped to origin main (bb7f49c) and EAS update c450008a on the preview channel (runtime 0.2.0).

## What changed

- **D4 professional bar:** Home, Discover, Canvas, Messages, Portfolio. Account opens from a 32 header avatar on every professional root bar (`components/AccountAvatar.tsx`), and has a back button. Tabs use `backBehavior="history"`. Homeowners and guests keep Account in the bar.
- **Root bells:** Discover, Canvas and Messages carry the bell once signed in (`useRootBar`).
- **H-30 filter button (D-NG-01):** beside the search; opens the H-31 filter sheet on the page's trade and area; applying opens H-31 already run (`run=1`, `years`).
- **Discover segment (D-NG-02):** not drawn. The sheet omits "Professionals | Shop" while Shop is not launched.
- **Inbox:** rows on the ivory ground, ruled; names wrap to two lines (A11Y-22).
- **Composer menu (D-NG-21..24):** homeowner plus (while `features.boards`), professional Tools; "Share a call link" and "Share a board" with a board picker that sends through the B-05 share API. Board row disabled on a new enquiry. AI draft rows left out until AI drafting exists.
- **A-09:** "Copy public link" for a verified professional (needs `EXPO_PUBLIC_PUBLIC_WEB_URL`, set in EAS preview); "My public profile" opens the public page.
- **P-07:** "Share profile" primary, "Edit profile" secondary, share icon in the bar, VerifiedBadge opens H-33.
- **P-13:** "Add project" is the filled primary with the plus icon.
- **Privacy and consent (D-NG-40..45):** ruled groups (What you agreed to, Choices you can change while `features.ai`, Questions or complaints). Notice view with pinned "Withdraw consent". Withdrawing a notice withdraws every purpose on it (D-NG-44, founder confirmed 28 Oct 2026: one step per notice, as sheet A-18 draws it). Idempotency key per notice (D-NG-45).

## Left out

- Business name in inbox rows and sender avatars in notifications: neither is in the contracts.
- Orders, Addresses, My AI drafts rows: Shop and AI drafting are not built.
- Service tags on Discover cards: needs `services` on the card contract.
- P-12 sensitive change review.
- `EXPO_PUBLIC_SITE_URL` and `EXPO_PUBLIC_SUPPORT_EMAIL` are not set in EAS preview, so Help, Terms, Privacy notice, Grievance and "Changed your number?" stay disabled on TestFlight.

## Checks

`pnpm check` 36/36, 1451 mobile tests; independent React review, three findings, two fixed, one already handled. Not checked on a device.
