# Debug: only one draft after a valid render

Status: resolved

## Symptoms

- Expected: Candidate Review contains at least two distinct, preserved drafts whenever a safe comparison can be rendered.
- Actual: the latest Automatic v4 session contained only `candidate-001`.
- Reported reason: OpenRouter could not complete the candidate audio review.

## Evidence

- Read-only inspection of `workdir/thaxh3bc/session-state.json` found authoritative state `manual_review_required` at revision 21 with recoverable error: `OpenRouter could not complete the audio review...`.
- Read-only inspection of `workdir/thaxh3bc/candidate-manifest.json` found exactly one registered candidate, `candidate-001`.
- `src/engine/specialistOrchestrator.ts` returned immediately from the Draft 1 audio-review exception handler. The only comparison-generation branch was below that return and guarded by `qualityReview.approved`.
- Therefore the local technical render succeeded, but a cloud listening failure prevented the workflow from attempting the separate constrained arrangement decision for Draft 2.

## Root cause

The orchestration state machine incorrectly coupled comparison eligibility to AI audio-review success. Technical validity was sufficient to preserve Draft 1, but not sufficient to enter `generating_options`; the server also allowed that state only from `musical_review`, not `technical_review`.

## Fix

- Reuse one comparison-generation helper from both the approved-review and unavailable-review paths.
- Prefer a distinct locally prevalidated arrangement option for OpenRouter to choose exactly; retain the existing safe execution-choice path when no second measured option exists.
- Permit `technical_review -> generating_options` only for the existing comparison endpoint.
- Keep the existing draft cap, distinct-plan validation, idempotency keys, immutable candidate registration, and mandatory human final choice.
- On Draft 1 audio-review failure, attempt and render Draft 2. If Draft 2 review also fails, enter Candidate Review with both registered drafts preserved.

## Safety

- No live provider requests.
- No saved session, candidate, library, final, or workdir artifact was modified.

## Verification

- `npx tsx src/server/automaticSessionState.test.ts` — passed.
- `npx tsx src/engine/specialistOrchestrator.checkpoint.test.ts` — passed, including the two consecutive audio-review failures regression.
- `npx tsc --noEmit` — passed.
- `npm test` — complete mocked suite and release documentation contract passed.
- `npm run build` — production client and `dist/server.js` built successfully.
