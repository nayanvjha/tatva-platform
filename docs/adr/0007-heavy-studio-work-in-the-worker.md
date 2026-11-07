# ADR 0007: heavy Studio work runs in the worker

Date: 7 November 2026. Status: proposed (REVIEW by the founder), D-DS-011.

## Context

Recognition, renders, drawing-sheet PDFs, package zips and large exports take seconds to minutes. The API answers requests in milliseconds and must not hold a request open that long.

## Decision

These are BullMQ jobs in `apps/worker`. The API creates a job record and returns it; the web shows only the stages the job reports. The precedent is the board export (J-25): `apps/worker/src/jobs/board-export.ts` writes `progress_total` and `progress_done` on its `board_exports` row, and the PDF is drawn by `apps/worker/src/exports/board-pdf.ts`.

## Consequences

- Each heavy Studio feature needs a job, a record with progress, and a deletion rule.
- Plan Studio's own PDF stays a browser print sheet until a worker sheet job exists (D-PS-10).

Checked against: `apps/worker/src/queues.ts`, `apps/worker/src/jobs/board-export.ts`, `apps/worker/src/exports/board-pdf.ts`.
