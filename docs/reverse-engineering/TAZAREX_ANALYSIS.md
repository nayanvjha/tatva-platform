# Tazarex "AI Home Design: Room Interior" funnel: reference analysis

## 1. Purpose, date, method and limits

**Purpose.** A read-only study of the marketing funnel and public terms of a consumer AI interior app, kept as a reference for Tatva's own homeowner onboarding, pricing presentation and trust copy.

**Date of study.** 23 November 2026. Document written 24 November 2026.

**Method.** WebFetch of public pages plus two WebSearch queries. No login, no app install, no downloads, no image fetches, no trial started.

**Limits.**

- WebFetch returns rendered text, not raw HTML. Head tags, viewport meta, script sources, stylesheet URLs, pixels and inline JavaScript were not observable. Anything about the stack below is marked inferred.
- The app itself was not run. Every product claim in sections 5 and 6 is read from the funnel page or the App Store listing, not tested.
- Figures quoted (prices, file sizes, ratings) are as shown on the pages on the study date and may have changed since.

## 2. Operator and product context

- Operator: TAZAREX s.r.o., Brno, Czech Republic (named on the contacts, terms and refund pages).
- The App Store developer page lists six apps: a LiDAR room scanner, a note taker, this interior app, a Kegel trainer, a hidden camera detector and a face rating app. The interior app is one product in a utility app portfolio, not the output of a dedicated home design company.
- Product name: "AI Home Design: Room Interior". App Store id 6744034615. Category Graphics and Design. Platforms per the store: iPhone (iOS 17 or later), iPad, Mac with Apple silicon (macOS 14 or later), Apple Vision (visionOS 1.0 or later). No Android listing was found.
- A sibling app, a 3D room scanner (id 6744270013), covers spatial capture. The interior app does not claim floor plan or measurement features.

## 3. Funnel structure section by section

The funnel at `home.tazarex.space/funnel/` is a single long page: a cinematic "step inside" story, an app summary, then two overlay panels that imitate a sign-up and confirmation. There is no FAQ, no pricing table, no named testimonials, no gallery grid, no blog.

| # | Section | Content (paraphrased) | Interaction | CTA |
|---|---|---|---|---|
| 1 | Hero | One large still of a furnished flat (alt text names a sage kitchen and oak floor). Headline invites the visitor to see what their space could become. | Scroll cue ("scroll to step inside"). Nav label "Interior AI" anchors to `#cinema-story`. | None yet |
| 2 | Set the mood | Same scene re-lit for day and evening. | Daylight / Evening toggle (first interactive element). | None |
| 3 | Sketch to space | Same floor plan, before and after redesign. Copy frames it as a fresh view of the same layout. | Before / After drag slider. | None |
| 4 | Focus | Copy about bringing the next interior idea into focus. | "Experience it again" link back to the top anchor. | "Start Free" |
| 5 | Editor's Choice badge | Claims the app shows the future of your home without costly mistakes. No source for the badge. | None | None |
| 6 | App summary card | App icon, title, a paragraph on AI suggestions from a room snapshot, feature list (AI room redesign, design styles, edit with text, furniture and palettes, save and share). Price note: 3 day free trial, then USD 7.99 per week, auto renewing. | None | "Start Free" |
| 7 | Store style information block | Seller, category, devices, 53.74 MB, age 4+, 16 languages. The live store listing read the same day says 565.2 MB, so the funnel figure is stale. | None | None |
| 8 | Footer | Privacy, terms, refund policy, copyright. | Links | None |
| 9 | "Get Free Version Now" panel | Social proof line about thousands of homeowners, "full access", "no charge right now". Trust bullets: Face ID / Touch ID payments, end to end encryption, Device Account Number, "Secured by Stripe", SSL. | Overlay panel | "Get Free Version Now" |
| 10 | "You're All Set!" panel | Says access is already activated, three getting started steps, a 4.9 star figure. | Overlay panel | "Download AI Home Design & Start" (OneLink to App Store) |

Every CTA ends at the same App Store deep link. No email field, quiz, photo upload or web checkout was observed in the rendered text.

## 4. Visual storytelling and image presentation

- **One scene, not many.** The whole story uses a single furnished apartment, re-lit and re-framed, rather than a gallery of rooms. The visitor is "immersed" in one flat.
- **Daylight / evening toggle.** Two pre-rendered stills of the same view swapped by a toggle. It reads as a product feature but the page does not say the app offers it; inferred to be a marketing device only.
- **Before / after slider.** One pair of pre-rendered stills (plan or bare room versus furnished result) with a drag handle. It is a page component, not a live generation.
- **What is pre-rendered.** Everything. No live inference, no carousel, no grid, no video was observed. Assets sit under `/funnel/assets/` with `?v=1` cache busting on the same origin.
- **Social proof visuals.** An "Editor's Choice" style badge and a 4.9 star figure, neither sourced. The US App Store listing read the same day showed 1 rating at 1.0 out of 5 and two one star reviews (one calling the app fake, one reporting crashes at upload and style selection before a fix).

## 5. Product experience as advertised

Read from the funnel and the store description. Nothing here was tested.

- **Redesign flow:** photograph a room, the AI proposes redesign options to preview, try styles, combine palettes, pick furniture, save and share. A store review describes the in-app order as upload first, then style selection.
- **Styles:** no named style list anywhere. The store gives three mood examples only: a cosy retro space, an ultra modern loft, a winter fairy tale atmosphere. The funnel says only "design styles".
- **Palettes:** advertised as "furniture and palettes" and "combine colour palettes". No palette names or swatches shown.
- **Text edits:** advertised as "edit with text". No example prompt or result shown.
- **Upload:** no upload control on the funnel. Implied by the flow and a review.
- **Save and share:** listed as a feature, not demonstrated.
- **Renders per run, resolution:** not stated.
- **Speed:** "instantly", "in seconds", "in a couple of clicks". No measured figure.
- **Platforms:** iPhone, iPad, Mac (Apple silicon), Apple Vision. No Android link, though the refund policy mentions Google Play generically.
- **Languages:** 16, including Hindi (English, Arabic, French, German, Hindi, Indonesian, Italian, Japanese, Korean, Portuguese, Russian, Spanish, Thai, Chinese, Turkish, Vietnamese).

## 6. Demonstrated vs advertised vs testable

| Item | Demonstrated on the page | Advertised | Testable publicly |
|---|---|---|---|
| Before / after transformation | Yes, one scene, pre-rendered | Yes | Only as a page slider |
| Daylight / evening lighting | Yes, one scene, pre-rendered | Not stated for the app | Only as a page toggle |
| Photo to redesign | No | Yes | No (needs install and trial) |
| Named styles | No | Vague (three mood examples) | No |
| Palette mixing | No | Yes | No |
| Text based edits | No | Yes | No |
| Furniture choice | No | Yes | No |
| Save and share | No | Yes | No |
| Speed | No | "Instantly", "in seconds" | No |
| Web app or demo upload | No | No | No |

Testing the product requires installing the iOS app and starting a 3 day trial that converts to USD 7.99 per week. This was not done.

## 7. Mobile-first and conversion mechanics

- **Mobile-first signals (inferred from content, since viewport meta was not visible):** single column story, scroll cue, drag slider, "For iPhone" label, Face ID / Touch ID copy, and a deep link that resolves to the App Store.
- **OneLink.** The exit link `https://ai-interior.onelink.me/RpZF` returns a 301 to `https://apps.apple.com/US/app/id6744034615?mt=8`. The onelink.me domain belongs to AppsFlyer's deep link service (inferred from the domain; the page does not name AppsFlyer). One link only; no Google Play link, no QR code.
- **Panel sequence.** Story scroll (hero, mood toggle, before/after) to app summary with price to "Get Free Version Now" panel to "You're All Set!" confirmation to App Store. Inferred: the two panels imitate a web checkout without taking payment, so the App Store trial is the real paywall.
- **Where price appears.** Only in the app summary card (section 6): "3 day free trial, then USD 7.99 per week". The panels say "no charge right now" and "full access" without repeating the weekly price, so a visitor can reach the download without seeing the trial promise and the price together.
- **Sticky CTA:** not confirmable from rendered text. Repeated "Start Free" buttons and the end panels suggest a persistent CTA pattern (inferred).

## 8. Pricing, trial, refund and privacy terms (as read)

**Funnel price.** 3 day free trial, then USD 7.99 per week, auto renewing until cancelled.

**App Store in-app purchases (US store, USD).** Week Pro 7.99; Week trial Pro 9.99; Week Pro 7.99 (duplicate entry); Year Pro 39.99; Week Pro no trial 9.99. No lifetime plan, no credit packs, no render quota stated. Source: https://apps.apple.com/us/app/id6744034615

**Refund policy** (https://tazarex.space/refund-policy). Purchases are described as generally final but reviewed case by case. The first charge after a trial may be refunded if requested within 48 hours and the service was not substantially used. Eligibility window 14 days with no substantial use. Refunds limited to the two most recent payments. App Store and Google Play purchases are refunded only by Apple or Google. EU 14 day withdrawal right noted. Chargebacks raised before contacting support may lead to suspension. Response in 5 to 7 business days, refund in 5 to 10 business days.

**Terms** (https://tazarex.space/terms). Czech law and courts, three year claim limit. Subscriptions may be daily, weekly, monthly, tri monthly or yearly. Cancel at least 24 hours before trial end to avoid conversion. Users keep ownership of uploads but grant the company a licence that includes promotional use. Moderation at the company's discretion.

**Privacy** (https://tazarex.space/privacy, same text at /privacy-policy). Uploaded images deleted from the server within 60 seconds after processing; generated results after 600 seconds. A device identifier is collected. Payments via an unnamed third party processor. The policy cites German BDSG and also covers other apps in the portfolio (including face tracking for the face rating app), so it is a shared policy. App Store privacy label: identifiers used to track, plus Device ID linked for third party advertising, developer marketing, analytics and personalisation.

## 9. Technology clues

Hard limit: only rendered text was visible, so no head tags, scripts or stylesheets were seen.

- **Hosting:** `home.tazarex.space/` serves the default "Welcome to nginx!" page, so the funnel is a static folder on an nginx host. Inferred: hand built static HTML rather than Webflow or Framer, since those platforms do not serve nginx default pages at the root.
- **Edge:** `robots.txt` is the Cloudflare managed "content signals" template with no User-agent or Disallow lines, and `tazarex.space` emails are hidden by Cloudflare email protection. Inferred: Cloudflare proxies both domains.
- **Assets:** same-origin images under `/funnel/assets/` with `?v=1` cache busting. No third party image CDN visible.
- **Attribution:** onelink.me deep link (AppsFlyer, inferred from the domain).
- **Payment:** "Secured by Stripe" text on the panel, but no Stripe checkout observed and the only exit is the App Store where Apple bills. Inferred: trust copy, not an active web payment.
- **Analytics, pixels, A/B tools, AI vendor, front end framework:** not observable. Unknown.

## 10. Lessons for Tatva

### Adopt

1. **Lead with one immersive scene and two cheap interactions.** A lighting toggle and a before/after drag explain the product in seconds, without a video, and both are static assets that load fast on a low-end phone.
2. **Put the lighting toggle in the real product.** Daylight versus evening is a genuine decision aid for Indian homes (west facing flats, warm tube light versus daylight), so it should be a feature of the render view and not only an advert.
3. **Show the price next to the trial promise, in the same block.** Tazarex separates them; doing the opposite protects Tatva from refund and review damage.
4. **Show languages in the hero.** Tazarex buries Hindi in a 16 language footer list; Tatva should surface Hindi and regional languages where homeowners first look.
5. **State a real image retention figure.** A numbered deletion promise (seconds, not "promptly") is a strong trust line, provided the figure is true and enforced by a job.
6. **Use a store style information block.** Size, age rating, devices and languages in the familiar App Store layout reads as honest, provided the figures are kept current.

### Avoid

1. **Fake checkout theatre.** A "Get Free Version Now" and "You're All Set!" sequence that activates nothing and ends at the App Store misleads the visitor and will be noticed in reviews.
2. **Unsourced social proof.** A 4.9 star figure and "thousands of homeowners" while the public US listing shows one 1.0 rating is a credibility risk; Tatva should quote only figures it can link to.
3. **Trust bullets on a page that takes no payment.** Face ID, encryption and Stripe claims where no transaction happens teach visitors to distrust the rest of the copy.
4. **Weekly auto renew framed as free.** USD 7.99 per week is roughly USD 415 a year at that rate (estimate, arithmetic on the listed figure); in India this framing invites chargebacks and store review damage.
5. **Unnamed styles with no gallery.** A buyer cannot judge taste before paying; Tatva should name styles and show at least one example per style.
6. **Stale facts.** 53.74 MB on the funnel versus 565.2 MB on the store undercuts every other number on the page; Tatva should source such figures from the build, not hand edit them.
7. **One shared privacy policy across unrelated apps.** Tatva's policy should describe only Tatva's data.
8. **Advertising tracking identifiers in a home photo app.** Indian DPDP Act expectations favour minimal identifiers (inferred policy point, not a legal opinion).

## 11. Capability table

| Feature | Demonstrated | Advertised | Testable publicly | Notes |
|---|---|---|---|---|
| Photo to redesign | No | Yes | No | Store description and funnel copy only |
| Named interior styles | No | Vague | No | Retro, ultra modern loft, winter fairy tale as examples |
| Colour palette selection | No | Yes | No | "Furniture and palettes", no swatches shown |
| Text based edits | No | Yes | No | "Edit with text", no example |
| Furniture selection | No | Yes | No | Store copy |
| Upload UX | No | Implied | No | Review mentions upload then style pick |
| Save and share | No | Yes | No | Feature list only |
| Daylight vs evening | Yes (page toggle, one scene) | Not stated for the app | No | Pre-rendered stills |
| Before/after slider | Yes (one scene) | n/a | Yes (on the page) | Marketing component, not generation |
| Renders per run | No | No | No | Not stated |
| Resolution | No | No | No | Not stated |
| Speed | No | "Instantly", "in seconds" | No | No figure |
| Floor plan / spatial | No | Sibling app (3D Room Scanner) | No | Separate app id 6744270013 |
| Web app | No | No | No | iOS, iPadOS, macOS, visionOS only |
| Android | No | No | No | Refund policy mentions Google Play generically |
| Pricing | Yes (funnel and store) | Yes | Yes (read) | USD 7.99/week after 3 day trial; 39.99/year; 9.99/week variants |
| Refund terms | Yes (policy page) | Yes | Yes (read) | 48 h post trial, 14 day window, two payments max |
| Image retention | Yes (policy text) | Yes | No | 60 s upload, 600 s result |
| Social proof | Claimed | 4.9 stars, thousands of users | Contradicted | US store: 1 rating, 1.0 |
| Web checkout | No | Implied ("Secured by Stripe") | No | Exit is App Store deep link |

## 12. URLs read

- https://home.tazarex.space/funnel/ (fetched twice: content pass and technical pass)
- https://home.tazarex.space/ (default nginx welcome page)
- https://home.tazarex.space/robots.txt
- https://tazarex.space/
- https://tazarex.space/terms
- https://tazarex.space/privacy
- https://tazarex.space/privacy-policy (same text as /privacy)
- https://tazarex.space/refund-policy
- https://tazarex.space/contacts
- https://ai-interior.onelink.me/RpZF (301 to the App Store)
- https://apps.apple.com/US/app/id6744034615?mt=8
- https://apps.apple.com/us/app/id6744034615
- https://apps.apple.com/us/developer/tazarex/id1797105559 (developer page, six apps)
- https://apps.apple.com/us/developer/tazarex/id1810089117 (404, wrong guess, ignored)
