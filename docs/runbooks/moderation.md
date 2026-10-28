# Runbook: moderation

**Status: for founder review.** Source: 12 §4.6, §5.3, §5.4; D-P14-06 (queue order). Owner: Ops; Support works the queue within its limits.

## How reports arrive

| Source | What happens before you see it |
|---|---|
| A member reports something | It stays visible until you decide. One open report per person per item. |
| Three different people report the same item | It is hidden at once, pending your review. |
| An uploaded image | Every profile and portfolio image waits in **Image review** until approved (staging uses staff review for all images). |

## The queue

1. Open **Reports**. Order: high severity first, then oldest first. High severity is abuse, inappropriate content and anything already auto-hidden.
2. The target is 24 hours from report to decision (the moderation SLA setting, `moderation.sla_hours`). Today shows reports past it as late.
3. Assign a report to yourself so a colleague does not work the same one. Ops can change severity; Support cannot.

## Deciding

1. Open the report. Give the access reason (for example "Report queue").
2. Read the item in context, the reporter's note and any earlier reports or actions against the same person.
3. Decide, with a reason code:
   - **Dismiss report**: nothing breaks the rules. If the item was auto-hidden, dismissing would show it again, so only Ops or Super admin may do that.
   - **Hide content**: the item disappears for everyone; the author is told.
   - **Send warning**: recorded on the person's record; the author is told. Warnings never feed a score.
   - **Suspend account**: Ops and Super admin only. Support escalates to Ops with a note instead.
4. The reporter is told the outcome, never the details.

## Images

1. Open **Image review**, or the Held images tab in **Reports**. Approve or remove each held image with a reason. Support may remove; only Ops and Super admin may release.
2. **[PROPOSED]** Held images also get 24 hours, because a held image stops a project being published.

## Copyright

1. Ask the reporter to identify the original work in their note.
2. Upheld: hide the image or project with `COPYRIGHT_UPHELD`.
3. A second upheld copyright report against the same professional suspends their publishing automatically (see [suspension.md](suspension.md)).
4. A contest comes through support and must be decided by a different staff member.

## Possibly illegal content [PROPOSED]

Never dismiss. Hide at once. Tell a Super admin and counsel. Do not download, screenshot or forward the content. The record is kept by the system.

## Restoring something hidden by mistake

Open the report and restore it (Ops and Super admin), with a reason.
