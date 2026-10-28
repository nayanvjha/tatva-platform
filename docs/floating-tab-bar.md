# Floating tab bar

Date: 28 Oct 2026. Branch `pro-nav-gaps`, shipped to origin main and the EAS preview channel.

The founder asked for a bottom bar in the style of a floating pill (reference: a social app's
floating bar), kept distinctly Tatva. This replaces the full-width white bar with the 2 x 24
bronze indicator (06 §12.4).

## What changed

- **D-TB-01 Floating pill.** `FloatingTabBar` in `apps/mobile/src/components/TabBar.tsx`, passed
  to expo-router `Tabs` as `tabBar`. A white pill (`surface.raised`, `radius.ctl`, hairline
  `border.subtle`, `shadow.soft`), 64 high (`bottom-nav-height`), inset 16 from each edge on the
  page ground, 8 above and `max(safe-area bottom - 8, 12)` below.
- **D-TB-02 No content behind the bar.** The bar takes its own space at the foot of the layout,
  so screens need no extra bottom padding and nothing scrolls under it. Full height at a 34 pt
  home indicator is 98, the same as the old bar, so the toast offset is unchanged.
- **D-TB-03 Active state.** One pattern only: a soft brand capsule (`surface.selected`) behind
  the selected tab that slides over 200 ms (`motion.duration.page`, ease-out), and jumps when
  the phone asks for reduced motion. The icon and label darken to `text.primary`; selection is
  also announced (`accessibilityRole="tab"`, `selected`), so it never relies on colour alone.
- **D-TB-04 Labels kept.** The existing bar always shows labels, so they stay (caption 500,
  115 percent cap, shrink to 85 percent on the narrowest phones instead of truncating).
- **D-TB-05 Destinations unchanged.** The bar draws the real Tabs routes. The proposed Explore,
  Create, Projects and Profile tabs were not added: Discover is Explore, Canvas is the nearest
  creation space, and there is no project-creation flow or Projects screen in the app yet.
  - Professional: Home, Discover, Canvas, Messages, Portfolio (Account from the header avatar).
  - Homeowner: Home, Discover, Canvas, Messages, Account.
  - Guest: Discover, Canvas, Sign in.
- Hidden tabs (`href: null`) are skipped; `tabPress` and `tabLongPress` are still emitted, so
  re-tapping a tab keeps its scroll-to-top behaviour, and `backBehavior="history"` is kept.

## Checks

- `pnpm check`: 36 of 36 tasks pass; mobile 72 suites, 1454 tests.
- New `components/tab-bar.test.tsx`: visible tabs only, selected state, press navigates,
  re-press does not, bar height with and without a home indicator.
- Not checked on a phone yet (founder tests on iPhone via TestFlight or the OTA update).

## Not done

- No dark mode: the app has none, so none was added.
- The bar stays visible with the keyboard open, as before.
