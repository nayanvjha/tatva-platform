# Runbook: rotating a provider or service key

Written for G-26 (26 Nov 2026). Keys live only in Railway variables; the console never shows or edits them (presence only).

## Known expiry
- **The Anthropic key on staging expires on 20 Dec 2026.** Before then, the founder creates a new key in the Anthropic console and sets it on the staging `api` and `worker` services (`ANTHROPIC_API_KEY`). Claude does not create accounts or enter keys.

## Steps (founder)
1. Create the new key in the provider's own console. Do not delete the old one yet.
2. In Railway, set the variable on every service that uses it (for AI keys: `api` and `worker`), in staging first.
3. Redeploy those services (variables apply on the next deploy).
4. Check: the console **AI settings** page shows the key as present; run one AI action on staging.
5. Then production, the same way.
6. Delete the old key in the provider's console. Record the date here.
