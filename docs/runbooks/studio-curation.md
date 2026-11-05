# Runbook: Studio curation and the content library

**Status: for founder review.** Written in TC3.7 (6 Nov 2026) from the console and routes as built in Track C Part 2 (TC-2, `docs/track-c-part-2-implementation.md` TC2.4) and Part 3 (TC-3, `docs/track-c-part-3-implementation.md`), decisions D-TC-14, D-TC-22 to D-TC-25 and D-TC-37 to D-TC-58 (all REVIEW). Nothing here is approved policy until the founder signs it off. Owner: Ops; Super admin for categories and the import.

Read [README.md](README.md) "Before you start" first: the console address, roles and reasons apply here too.

## 1. What you are curating

| Thing | Where it comes from | Where members see it |
|---|---|---|
| A **design** made from an idea | A verified professional's published portfolio photo (TC-2, "Add from Ideas") | The one Canvas feed, ST-01, ST-02, Studio search |
| A **library design** | A library asset you published, with a source and a licence (TC-3) | ST-01 (`GET /studio/feed`) and its own detail page only; never in the Canvas feed (TC3-Q2) or Studio search (community Phase 4) |
| A **category** | Created by staff | Studio category chips and filters |

Every member-facing switch: `features.studio` shows the Studio. `features.licensed_content` must also be on for any design whose file came from outside Tatva; it is **off on every environment** and stays off until the gates in section 6 are met. A Tatva editorial file needs only `features.studio`.

## 2. Designs from ideas and categories (console, Studio)

1. Open **Studio** in the Platform group. Three views: **Designs**, **Add from Ideas**, **Categories**. Support can read; Ops and Super admin act.
2. **Add from Ideas:** pick an eligible photo, choose **Make a design**, check the title and summary (prefilled from the caption) and the suggested category. Give a reason.
3. **Publish** needs a published category and a photo that is still eligible. If it cannot go live the button is replaced by "Photo left Ideas" or "Category not published". **Hide** takes the design down at once (stronger reason, at least 10 characters).
4. **Categories:** Ops add and edit; only Super admin publishes, retires or renames a live category. Retire is blocked while published designs use it.

Every action writes one audit row with your reason.

## 3. The content library (console, Studio, Library)

Pages: **Library** (ADM-30, assets by status with counts, and a Duplicates view), the asset page (ADM-31) and **Sources and licences** (ADM-32).

1. **Source first.** Add the source (who supplies images: Tatva editorial, a contributor, a brand, a creator, a provider). Pinterest, Instagram and Houzz are refused by name and by link. Member and AI sources are refused in this Part.
2. **Licence next.** Record the licence with its allowed uses (display, commercial, edit, AI features, AI training), the attribution text, start, expiry and review date, and the signed agreement or evidence file. Non-commercial (NC) and no-derivatives (ND) licences are refused. A licence can never be deleted and its terms never change: you may only bring its expiry earlier or edit the takedown contact. New terms mean a new licence and a **Re-link** on each asset, which sends the asset back to review and hides its design until it is published again.
3. **Asset.** Add an asset, or a **research reference** (a link and notes only; the link is stored as text and nothing ever fetches it). An asset moves along the status graph; the page shows only the moves allowed now, and a refused move lists each missing item.
4. **Upload.** Upload the image to the asset. The worker scans it, strips location data, makes the display sizes, and holds it if it is below the minimum long edge (1,200 px feed, 1,600 px editorial, PROPOSED, TC3-Q5) or matches a library photo, a portfolio photo or a removed photo. A held duplicate shows in **Duplicates**; clear the mark only when you are sure (the old mark is kept).
5. **Approve** asks five questions, all required: people shown; model release on file; no watermark or logo; interior content; not AI-generated stock. People shown without a release is refused.
6. **Publish** needs: approved; a complete rights record; a licence that has not expired and allows display and commercial use; attribution text; an active category; a title; a clean, approved file at or above the minimum size; and, for an outside file, `features.licensed_content` on. Publishing makes or updates the Studio design.
7. **Bulk** (category and status moves that need no licence change, up to 200) is an API route only; the console has no bulk select yet (community Phase 12).

The **import** form (Super admin) exists but every run is refused or ends with no adapter: it refuses production, refuses while `features.licensed_content` is off, and no real provider is connected. Do not ask for provider keys.

## 4. Rights

These rules hold for every library image. If any one is not met, do not publish.

| Rule | Why | Where it is enforced |
|---|---|---|
| Every image has a source, a licence row and evidence (the signed agreement, or the provider's licence snapshot) | Provenance for every image we serve | The move to `permission_granted` refuses `licence_evidence`; publish refuses incomplete rights |
| Display rights never imply AI rights | Every stock and agency licence read on 3 Nov 2026 bans AI training | `allowed_ai_features` and `allowed_ai_training` default to false on every licence |
| No scraping, hotlinking or re-hosting of Pinterest, Instagram, Houzz or any platform | Their terms forbid it; Indian fair dealing does not cover a commercial feed | Names and links refused; a research reference is text only |
| A hotlink-only licence (for example Unsplash) can never reach `licensed` | We cannot self-host those images | Status graph |
| The attribution text is shown verbatim under the image | Licence terms | Footer on ST-02; you cannot crop or edit it away |
| No watermark removal, no crops that hide a credit, no AI edits to disguise a source | A changed copyrighted image is still a copy | Approve checklist; your judgement |
| Identifiable people need a model release | Personality rights | Approve checklist |
| The original file is never public | Standalone-file clauses; legal record | Only display sizes are served |
| Expiry is automatic | Licences end | J-35 hides an expired asset's design within the hour |
| Review dates are kept | Terms change | J-34 sends assets past their licence review date back to review (only while the switch is on) |

## 5. Takedown

1. A rights holder's complaint arrives as a removal request. Open **Removal requests**.
2. Opening a request on a published library image moves the asset to `takedown_requested` and hides its design at once: it leaves the feed, the detail page, related items and the public image link.
3. Decide:
   - **Removed:** the asset becomes `removed` (final), the file is marked removed and fingerprinted so it cannot be uploaded again, and its display sizes are purged. The original stays private until counsel sets a retention period.
   - **Rejected or withdrawn:** the asset goes back to `published`, but only if every publish rule still holds (for example, the licence has not ended meanwhile). Otherwise it stays hidden and the audit row lists what is missing.
4. Clocks: the seeded acknowledge and resolve times are PROPOSED and counsel must restate them against the February 2026 IT Rules amendment (CQ-05). Until then, treat every rights complaint as same-day.
5. Two-person rule: the setting `library.two_person` exists and is **off** (TC3-Q4). When on, publish and remove need a staff member other than the approver, or a Super admin.

## 6. Before anything from outside Tatva is switched on

All are open on 6 Nov 2026; nobody switches on `features.licensed_content` until each is written down:

| Gate | Who |
|---|---|
| OD-01 (TC3-Q1): which non-portfolio sources may enter production, and in which order | Founder |
| Written confirmation from Pixabay of its competing-service clause (CQ-04); from Unsplash of its anti-aggregation clause, only if link-outs are ever wanted (TC3-Q7, default no) | Ops, founder |
| Contributor, manufacturer and creator agreement templates | Counsel |
| Portfolio terms cover Studio display and crops (KB-Q-101) | Counsel |
| Takedown clocks under the February 2026 amendment (CQ-05) | Counsel |
| Retention of removed originals | Counsel |
| Inference-time AI use of licensed images (CQ-06) | Counsel |
| Tag and footer wording (TC3-Q3); minimum sizes checked on the low-end Android phone (TC3-Q5); two-person rule (TC3-Q4) | Founder |

## 7. Staging pilot

On staging there is one Tatva editorial test design made by the pilot script (asset `5c1c1960-25c3-47a3-b819-45ce7040b63a`, design `d7187e90-cdad-4a12-94b0-7d4ef5d4bdc1`, 6 Nov 2026). The command and its guards are in `docs/deploy.md` ("Staging library pilot"). To take it down, move the asset to `removed` on its Library page with a reason.
