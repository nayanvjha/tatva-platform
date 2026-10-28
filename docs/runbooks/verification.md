# Runbook: professional verification

**Status: for founder review.** Source: 12 §4.1 to §4.5. Owner: Ops.

The promise to professionals is "Under review, usually within 24 hours". That holds only if the queue is worked every day, weekends included. Working hours are still to be decided (12 §9 G-12).

## Daily

1. Open **Today** (the console home). The Verifications count and its oldest age are at the top. Anything older than 24 hours is marked late.
2. Open **Verifications**. The oldest case is first. Re-reviews carry a "Re-review" label and show the old and new values side by side.

## Deciding a case

1. Open the case. Give the access reason (for example "Verification queue").
2. Wait if a document still shows "Scanning". The decision buttons stay off until every document is scanned.
3. For each document check:
   - it is the right kind for its slot, readable, complete and in date;
   - the name matches the profile's display or business name;
   - business proof (GST, trade licence or Udyam) matches the business name;
   - there is no sign of alteration.
4. **Duplicates.** Search **People** for the same business name. Two profiles for one business: decide which is genuine; reject the other with a case-level reason.
5. **References.** Call each reference from a Tatva phone. Record only the outcome (confirmed, not reachable, negative), never what was said.
6. **Architects.** Look the COA number up in the Council of Architecture's online directory and check the name matches. Match: tick "COA checked". No match or a different name: needs more, with `COA_NOT_FOUND` or `COA_NAME_MISMATCH`. Until the check passes, the word "Architect" is not shown anywhere on the profile.
7. Decide each document: accepted, needs more, or rejected, with a reason code for anything not accepted.
8. Decide the case:
   - **Verified** when every required document is accepted (and the COA check is done for an Architect). The profile appears in Discover at once.
   - **Needs more** when something can be fixed. Pick the documents and reason codes; the professional sees exactly what to replace.
   - **Rejected** when it cannot be fixed. Pick the case reason and write a note the professional will read.
9. The console moves to the next case.

## Special cases

- **Needs more, again.** Review only the replaced documents. **[PROPOSED]** After a third needs-more on the same document you may reject instead.
- **Altered documents or impersonation.** Reject, then consider suspending the account (see [suspension.md](suspension.md), reason `FALSE_DOCUMENTS`).
- **Revoking verification later** (no screen yet):

  ```
  railway ssh --service api -- node dist/cli/verification.js revoke --professional <id or slug> --by <your email> --reason-code <code> --reason "<at least 10 characters>"
  railway ssh --service api -- node dist/cli/verification.js reinstate --professional <id or slug> --by <your email> --reason "<text>"
  ```

  Reinstatement must be done by someone other than the person who revoked.
