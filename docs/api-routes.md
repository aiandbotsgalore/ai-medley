# Current API Route Inventory

This list is generated from the Express registrations in `server.ts` and checked by `scripts/release-contract.mjs`. Routes remain local-only and are subject to Host/origin/fetch-site policy.

For Automatic workflow v4, `/api/medley-intelligence/design`,
`/api/session/design-plan`, `/api/apply-transition`,
`/api/render-review-candidate`, `/api/session/audio-review`,
`/api/session/quality-review`, and
`/api/session/prepare-comparison-option`, `/api/session/human-review`, and
`/api/finalize-medley` form the durable workflow path. The v4 path uses a
deterministic local brief and execution compiler; it does not call a context
specialist or a production/tool-execution provider. `/api/exec`,
`/api/file-read`, and `/api/file-write` remain Manual Model routes. Their
`expert` capability is intentionally powerful and is not a containment claim.

- `DELETE /api/checkpoint/:sessionId`
- `DELETE /api/history/:id`
- `DELETE /api/library/:id`
- `DELETE /api/session/:sessionId/discard`
- `GET *`
- `GET /api/audio-file`
- `GET /api/audio-probe/:id`
- `GET /api/audio-raw/:id`
- `GET /api/audio/:id`
- `GET /api/audio/:id/download`
- `GET /api/checkpoint/:sessionId`
- `GET /api/checkpoint/:sessionId/compatibility`
- `GET /api/checkpoints`
- `GET /api/config`
- `GET /api/file-read`
- `GET /api/health`
- `GET /api/history`
- `GET /api/session/:sessionId/design-authority`
- `GET /api/library`
- `GET /api/preferences`
- `GET /api/provider/cheaper-inference/models`
- `GET /api/session/:id`
- `GET /api/session/:id/stream`
- `GET /api/session/:sessionId/candidates`
- `GET /api/session/:sessionId/candidates/:candidateId/audio`
- `GET /api/session/:sessionId/candidates/:candidateId/previews/:transitionId/audio`
- `GET /api/sessions/reviewable`
- `GET /api/session/:sessionId/state`
- `GET /api/storage/inventory`
- `GET /api/waveform/:id`
- `POST /api/apply-transition`
  - Measures the exact two source windows, turns down only the louder side,
    renders with the current non-collapsing blend policy, and rejects audible
    gaps, severe center-energy loss, or a major level jump before registration.
- `POST /api/audio-analysis/local`
- `POST /api/checkpoint`
- `POST /api/exec`
- `POST /api/file-write`
- `POST /api/finalize-medley`
- `POST /api/library`
- `POST /api/library/recover`
- `POST /api/library/analysis`
- `POST /api/library/cache`
- `POST /api/medley-intelligence/design`
- `POST /api/medley-quality`
- `POST /api/preferences/reset`
- `POST /api/promote-internal-probe`
  - Atomically promotes a technically valid verified internal scratch medley MP3 into a registered candidate via `probe-journal.json`, preserving idempotency and cleaning up discarded scratch probes.
- `POST /api/provider/cheaper-inference`
- `POST /api/provider/cheaper-inference/preflight`
- `POST /api/provider/gemini`
- `POST /api/provider/gemini-decisions/preflight`
- `POST /api/provider/openrouter`
- `POST /api/provider/openrouter/preflight`
- `POST /api/render-internal-probe`
  - Renders a single-pass scratch medley MP3 (`internal-probe-vNNN.mp3`), checks decoded-MP3 true peak (`<= -1.0 dBTP`) and bounded duration integrity, and extracts post-render seam slices for verification without consuming a user draft slot.
- `POST /api/render-review-candidate`
- `POST /api/section-pair-evaluate`
- `POST /api/session/:id/cancel`
- `POST /api/session/audio-producer-plan`
- `POST /api/session/audio-review`
- `POST /api/session/design-plan`
- `POST /api/session/execution-report`
- `POST /api/session/finish`
- `POST /api/session/human-review`
- `POST /api/session/manual-review-required`
- `POST /api/session/prepare-comparison-option`
- `POST /api/session/preview-seam-review`
  - Scores live pre-render transition preview clips from `session.executionResults` via Gemini Decisions (chunked across all seams) with local PCM-only fallback, without requiring a registered candidate.
- `POST /api/session/metrics`
- `POST /api/session/project-brief`
- `POST /api/session/quality-review`
- `PUT /api/config/cheaper-inference-key`
- `PUT /api/config/openrouter-key`
- `PUT /api/config/ui`
- `PUT /api/library/reorder`
