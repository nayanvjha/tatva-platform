# Runbook: onboarding a professional

**Status: draft for founder review (MVP-T27, 10 Dec 2026).** Owner: Ops. Used for recruiting the first 15 to 20 verified professionals (gate G7). The verification document section is a placeholder until the founder records the document standard (gate G3, MVP-D-009 and MVP-D-082). Items marked **[PROPOSED]** still need a decision.

This is the script a staff member follows to bring one professional from "agreed to join" to "verified and visible in Discover". It names the app screen the professional sees and the console screen you open. Read [README.md](README.md) "Before you start" first: console sign-in, roles, and reasons.

## Before the call

1. Confirm the professional agreed to join and which of the categories offered on P-02 fits them.
2. Note the phone number they will sign in with. It goes into the app and, if you need to find them, into the **People** phone search box only. Never put it in a link, a chat or a shared sheet.
3. Ask them to have ready:
   - at least **3 photos of finished work from one project** that they have the right to publish;
   - the city or areas they serve and the services they offer;
   - their verification documents (see "Verification documents" below; the list is not final yet).
4. **[PROPOSED]** Book 30 minutes on a call or in person. A first-time professional usually needs help only with the photos and the documents.

## In the app, with the professional

The professional uses the Tatva app on their own phone. You never sign in as them and never ask for their sign-in code.

| Step | Screen in the app | What to tell them |
|---|---|---|
| 1 | Sign in with their phone number. On "How will you use Tatva?" choose **I'm a home professional** | Use the number they will keep; it is their account. |
| 2 | P-02 Category ("Step 2 of 7") | Pick the one that matches their documents. "Architect" is shown only after the Council of Architecture check (see [verification.md](verification.md)). |
| 3 | P-03 Service area | The areas where they will take work. |
| 4 | P-04 Services | Only services they actually offer. |
| 5 | P-05 Your work | Name the project, add at least 3 photos, tick the rights box. Tap **Photo tips** for the in-app help (below). |
| 6 | P-06 Verification | Upload the documents the screen asks for. See "Verification documents". |
| 7 | P-07 Preview | Check the profile reads well, then submit. While documents are checked the preview says "Only you can see this" and "We usually review within 24 hours." |

Every step saves as they go. If they stop, they resume on the same step next time they open the app.

### Portfolio photos: what the app already tells them

The **Photo tips** sheet under the photo grid (P-05, and the project editor later) says, in the app's own words:

- use photos of finished work they did themselves;
- start with at least 3 photos from one project; a project can have up to 20;
- show the whole space, from a corner or the doorway, in good light;
- leave out people, client names, addresses and documents;
- only add photos they have the right to publish, and ask anyone shown first;
- location data is removed from every photo;
- new photos appear on their profile after the team checks them.

Common problems on the call:

- **"This file could not be accepted."** The file was refused by the upload check. Choose a different photo.
- **"Held for review."** A staff member must look at that photo. It does not count toward the 3; add another to continue now.
- **Photos still uploading or checking.** They can continue; the project stays a draft until the photos are ready.
- **No camera or photo access.** The app explains how to allow it in Settings.

## Verification documents

> **PLACEHOLDER, pending gate G3.** The document list per professional type and the expiry rules are not decided (MVP-D-009, MVP-D-082). Until the founder records them in `FOUNDER-AND-EXTERNAL-GATES/G3-EVIDENCE.md`, do not tell a professional which documents are required beyond what the P-06 screen itself asks for, and do not promise that any document will be accepted. When G3 is recorded, replace this box with: the list per type, what "in date" means for each, and what to say when a document is missing.

## In the console, after they submit

1. **Image review.** Approve or remove each of their held portfolio images with a reason (see [moderation.md](moderation.md) "Images"). A held image stops the project being published.
2. **Verifications.** Their case appears in the queue. Decide it as in [verification.md](verification.md): check each document, the name match, duplicates in **People**, references, and the COA check for an architect.
3. **Verified** puts the profile in Discover at once. **Needs more** tells the professional exactly which document to replace.

## Check it worked (read-only)

1. In **People**, open their record with the reason "Onboarding check". The role is professional and verification is Verified.
2. In the app, from a homeowner test account on staging, search Discover for the business name. The profile and the published project show.
3. Note in the recruitment list (outside the repository, no phone numbers in shared places): date, category, verified yes or no, and anything that confused them. Repeated confusion is a candidate for a help-text change.

## Not covered here

- Recruiting itself, the recruitment list and any payment or incentive (gate G7, founder).
- The verification document standard (gate G3, founder).
- Suspending or removing a professional: [suspension.md](suspension.md).
