# Runbook: an AI provider is down or slow

Written for G-26 (26 Nov 2026).

## How you find out
- Members see "This took too long, so we stopped it" or "The image service is busy" on AI runs.
- Console: **AI and media > AI spend** shows many failed runs for one capability this month; **AI runs** filtered by Failed shows `PROVIDER_UNAVAILABLE` or `TIMED_OUT`.
- The provider's own status page.

## What to do
1. Confirm it is the provider and not Tatva: check the provider status page, and the Queues page for a backed-up `ai` queue.
2. To stop new runs of one capability: in the console **AI settings**, pause the capability (super admin, reason). To stop all AI: turn on the kill switch. Members then see "not available right now" instead of failures. Nothing is charged for failed runs (credits are charged only when a run stores something).
3. If a fallback adapter is configured for the route (`ai.routes`), it takes over automatically after the retry ladder; check AI runs for the fallback provider name.
4. When the provider is back, unpause. Failed runs are not retried automatically; members try again.
5. Note the start and end times for the monthly cost reconciliation.
