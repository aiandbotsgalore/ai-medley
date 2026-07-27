# AI Medley Architect GUI/UX Redesign

**Status:** Approved for autonomous sequential implementation

**Date:** 2026-07-27

**Source brief:** `AI_Medley_Architect_GUI_UX_Codex_Master_Prompt_v4.md`

**Runtime authority:** `AGENTS.md`, `docs/current-operations.md`,
`docs/api-routes.md`, contract tests, then runtime implementation

## Product intent

AI Medley Architect should feel like a calm, trustworthy music producer:
creative enough to invite listening and comparison, precise enough to explain
what is happening, and incapable of overstating readiness or completion.

The redesign is presentational. It does not replace Automatic v4, introduce a
parallel workflow state, change provider routing, weaken local validation,
overwrite artifacts, select a draft for the user, or infer a final MP3 from a
client event.

## Design direction — The Mastering Desk

The interface should resemble a modern mastering desk rather than a telemetry
dashboard: broad working surfaces, a clear signal path, warm material cues,
restrained diagnostic typography, and one obvious decision at a time.

### Core palette

| Name | Hex | Purpose |
|---|---|---|
| Pitch | `#090B0C` | Canvas and deepest recesses |
| Slate | `#151A1C` | Working surfaces and cards |
| Paper | `#F2EEE5` | Primary text and selected labels |
| Copper | `#E6A45A` | Creative activity, selected draft, musical emphasis |
| Tide | `#63D7C8` | Verified, connected, safe, complete evidence |
| Coral | `#F07D76` | Failure, blocked action, destructive warning |

Alpha variants of these colors provide borders and fills. No global rule
rewrites arbitrary gray utilities.

### Typography

- **Display and body:** Segoe UI Variable/system sans. Sentence case by
  default, with generous line height and 14–18px body sizing.
- **Evidence and diagnostics:** Cascadia Mono/Consolas. Use only for IDs,
  timestamps, durations, hashes, model names, raw logs, and compact status
  evidence.
- Do not load an external web font or add a network dependency.

### Signature element

The **Session Tape** is a horizontal, non-navigational signal path:

```text
● Prepare ━━━ ○ Analyze & plan ━━━ ○ Render drafts ━━━ ○ Choose ━━━ ○ Verify final
```

It explains the current journey using authoritative projection state and
bounded client activity. Completed sections describe work already preserved;
the highlighted section describes current work; the final section can appear
complete only when final integrity is verified.

### Motion

- Use motion only for progress, opening a disclosure, or moving focus between
  meaningful stages.
- Respect reduced motion.
- No continuous decorative shimmer, pulsing text, or animated gradients.

## Information architecture

```text
Application
├─ Header
│  ├─ Product identity
│  ├─ Current session truth
│  └─ New session / Settings / bounded Cancel
├─ Session Tape (explanatory, not workflow authority)
├─ Session
│  ├─ Prepare
│  │  ├─ Track workspace
│  │  ├─ Mix brief
│  │  ├─ Readiness
│  │  └─ Create medley drafts
│  ├─ Produce
│  │  ├─ Current task and trustworthy progress
│  │  ├─ Preserved work / next step
│  │  └─ Diagnostics disclosure
│  ├─ Candidate Review
│  │  ├─ Draft comparison and listening
│  │  ├─ Recommendation (advisory)
│  │  ├─ Human choice
│  │  └─ Finalization state
│  └─ Verified Final
│     ├─ Playback / download
│     ├─ Integrity evidence
│     └─ Local path
└─ History
   ├─ Recoverable sessions
   └─ Completed / missing / legacy records
```

“Session” replaces “Workshop.” History remains a separate tab. Prepare,
Produce, Review, and Verify are state-dependent views, not navigable pages that
could contradict the workflow.

## Screen specifications

### Prepare

```text
┌───────────────────────────────┬──────────────────────────────────────────┐
│ Tracks for this medley        │ Your mix                                 │
│ 6 selected of 8               │ Automatic · Smooth transitions           │
│                               │ About 10 min · 5 sec blends              │
│ [✓] Track name   Analyzed     │                                          │
│ [✓] Track name   Analyzing…   │ Ready to create drafts                   │
│ [ ] Track name   Not included │ Local engine online                      │
│                               │ OpenRouter credential configured          │
│ + Add audio                   │                                          │
│                               │ [ Create medley drafts ]                 │
└───────────────────────────────┴──────────────────────────────────────────┘
```

- Lead with selected tracks, not a mostly empty upload target.
- Upload remains available as a compact, obvious action.
- Readiness uses exact language: engine online, credential configured, or
  connection verified. “Ready” is reserved for all required prerequisites.
- The action label states the outcome.
- AI Best Mix track priorities remain available beside the pool where they are
  meaningful; advanced provider and learned-taste controls remain in Settings.

### Produce

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Analyzing the selected tracks                                            │
│ Finding phrases, vocals, harmony, and structure before planning.         │
│ ███████████████████░░░░░  7 of 9                                        │
│                                                                          │
│ Preserved so far: selected tracks and session checkpoint                 │
│ Next: choose a locally authorized arrangement                            │
│                                                                          │
│ [ Stop safely ]                 [▸ Technical details and activity]        │
└──────────────────────────────────────────────────────────────────────────┘
```

- One plain-language task is primary.
- Progress is determinate only when the denominator is authoritative.
- Logs, iterations, model IDs, provider attempts, FFmpeg details, and quality
  metrics remain available in Diagnostics.
- If SSE reconnects, say that live updates are reconnecting and that server
  work/preserved drafts are unaffected.

### Failure and recovery

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ No final MP3 was created                                                 │
│ OpenRouter could not produce a valid arrangement. No draft was rendered. │
│ Your tracks and prior drafts are preserved.                              │
│                                                                          │
│ [ Retry AI ] [ Change model ] [ Cancel ]  [▸ Technical details]          │
└──────────────────────────────────────────────────────────────────────────┘
```

- Separate what failed, what exists, what is preserved, and what action is
  safe.
- Never collapse a preserved draft into a generic error.
- Interrupted sessions lead with Resume or Review preserved drafts, not model
  names or internal correction counters.

### Candidate Review

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ CHOOSE · 2 drafts ready                           AI recommends Draft 2   │
│ Listen to each option. You—not the AI—choose the final medley.            │
│ [ Draft 1 · Original ] [ Draft 2 · Smoother handoff ]                    │
│ ┌──────────────────────────────────────────────────────────────────────┐ │
│ │ Shared player and visual timeline                                   │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ What changed                 Listen for                                  │
│ • Transition 3 softened      • Vocal separation                          │
│ [▸ Why the AI recommends this] [▸ Transition previews]                   │
│ [▸ Tell the app about your taste]            [ Use Draft 2 as Final ]    │
└──────────────────────────────────────────────────────────────────────────┘
```

- Preserve the existing shared-player, immutable tabs, lineage, technical
  details, and explicit final choice.
- Display the projection title/message and top-level recovery state.
- Keep recommendation visually separate from selection/approval.
- Preference tags are optional and collapsed until requested.

### Finalizing and verified final

- While finalizing: display “Verifying and promoting your chosen draft,” the
  selected draft, preserved-candidate statement, and disabled contradictory
  actions.
- On interruption: display the projection’s Resume finalization action.
- Only verified completion displays Tide/verified styling, final player,
  download, local path, hash/integrity disclosure, and finalized time.

### History

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Needs your attention                                                     │
│ Drafts preserved · Jul 27 · [Review drafts]                              │
│ Finalization interrupted · Jul 26 · [Resume verification]                │
│                                                                          │
│ Finished medleys                                                         │
│ Verified final · Jul 25 · [Open] [Download]                              │
│ Output missing · Jul 20 · [View details]                                 │
└──────────────────────────────────────────────────────────────────────────┘
```

- Merge raw history with the existing reviewable-session projection.
- Add reconciliation status to history responses without rewriting records.
- Download is present only when a verified/available output is projected.
- Delete checks the server result and makes its history-only scope explicit.

## Interaction flows

### New Automatic session

1. User selects at least two tracks.
2. UI shows exact prerequisites and current mix summary.
3. User activates Create medley drafts.
4. Focus moves to the primary production heading.
5. The Session Tape advances from bounded client progress and server state.
6. A preserved draft immediately moves the experience to Candidate Review.
7. The user listens, selects, and explicitly activates Use as Final.
8. UI re-fetches authority and shows Finalizing until verified evidence exists.
9. Verified Final becomes the only success state.

### Refresh or restart

1. The browser requests newest reviewable projections and checkpoints.
2. Candidates take precedence and restore Candidate Review.
3. A verified final restores Verified Final.
4. A compatible checkpoint offers Resume with plain-language context.
5. Missing/unverified artifacts remain visible with a safe recovery message.

### Keyboard

- Header → Session/History tabs → stage heading → primary content → primary
  action → diagnostics.
- Track checkboxes, play, reorder, and remove remain native controls.
- Settings traps focus, Escape performs Cancel, and Save is explicit.
- Candidate tabs use roving focus; player and choice remain candidate-scoped.
- After async stage changes, focus moves only when needed to the new `<h2>`;
  live regions announce progress/error without stealing focus.

## Component hierarchy

```text
App (effects and orchestration only)
├─ AppHeader
├─ WorkflowStageRail
├─ WorkspaceTabs
├─ PreparationWorkspace
│  ├─ LibraryWorkspace
│  ├─ MixBriefCard
│  └─ ReadinessCard
├─ ProductionWorkspace
│  ├─ PrimaryActivity
│  └─ DiagnosticsDrawer
├─ CandidateReviewPanel
├─ HistoryBrowser
└─ ConfigPanel
```

`deriveWorkflowPresentation()` is a pure adapter. It may consume existing
authoritative projections and bounded client activity but cannot mutate state,
write artifacts, trigger effects, or infer completion.

## Self-critique before implementation

- A workflow rail can become generic SaaS decoration. The Session Tape avoids
  that by using audio signal-path language, being non-clickable, and reflecting
  only actual production evidence.
- Dark studio interfaces often become black-plus-neon dashboards. Copper is
  the creative/selected signal, Tide is reserved for verified/safe evidence,
  and large Paper typography replaces excessive cyan monospace.
- A settings redesign can grow into an unrelated architecture rewrite. This
  plan keeps one dialog and the existing schema, correcting only transaction
  semantics, grouping, duplication, and mode scope.
- Hiding diagnostics can hinder expert debugging. Diagnostics remain one
  disclosure away, preserve raw evidence, and automatically open when a
  technical error requires it.
- Moving Library out of a narrow rail can increase churn. The work is staged:
  responsive width and hierarchy first, deeper extraction only when tests prove
  behavior remains stable.

## Implementation plan

Each phase is independently tested and committed. A phase may be rolled back
without rewriting user data because schema/state-machine/rendering changes are
outside the redesign unless explicitly named.

### Phase 1 — Truthful presentation foundation and shell

**Status:** Complete — focused and full offline gates passed 2026-07-27.

**Files:** add `src/utils/workflowPresentation.ts`,
`src/utils/workflowPresentation.test.ts`, and
`src/components/WorkflowStageRail.tsx`; modify `src/App.tsx`,
`src/components/Header.tsx`, `src/index.css`,
`src/utils/accessibility.test.ts`, and `package.json`.

**Changes:** pure presentation projection with a verified-final guard; Session
Tape; human wording; Session/History labels; remove duplicate cancel,
decorative idle-output facts, runtime style injection, heuristic completion
language, and continuous shimmer; expose SSE reconnect status; hide Manual
model switching in Automatic.

**Acceptance:** every state maps to one task/stage; verified completion is
impossible without verified final evidence; existing effects and server calls
remain behaviorally equivalent.

### Phase 2 — Preparation workspace and honest configuration

**Status:** Complete — full offline gate passed 2026-07-27.

**Files:** modify `src/components/LibrarySidebar.tsx`,
`src/components/ConfigPanel.tsx`, `src/App.tsx`,
`src/utils/configMigration.test.ts`, and focused tests.

**Changes:** selected-track/readiness/mix-brief hierarchy; Create medley drafts
CTA; exact online/configured wording; response handling; transactional
Settings Save/Cancel; one OpenRouter credential section; mode-specific
provider/audio/capability controls.

**Acceptance:** Cancel leaves configuration unchanged; Save applies once;
Automatic/AI Best Mix remain contract-accurate; track controls remain keyboard
operable.

### Phase 3 — Production status and diagnostics

**Status:** Complete — full offline gate passed 2026-07-27.

**Files:** add `src/components/ProductionWorkspace.tsx` and
`src/components/DiagnosticsDrawer.tsx`; modify `LogPanel`, `MetricsSidebar`,
`MedleyMatchPanel`, `App.tsx`, and focused tests.

**Changes:** one plain-language current task, trustworthy progress, preserved
work, next step, safe cancel; move logs/models/iterations/metrics/design
evidence into an accessible disclosure; stop log-string stage inference.

**Acceptance:** reconnect/render/review/error are clear without raw logs;
diagnostics remain complete and keyboard accessible; metrics never imply
approval or completion.

### Phase 4 — Recovery and History truth

**Status:** Complete — focused and full offline gates passed 2026-07-27.

**Files:** modify `server.ts`, `src/server/startupReconciliation.ts` and tests
only if a pure projection helper is needed, `HistoryBrowser.tsx`, `App.tsx`,
and `src/server/endToEndWorkflow.test.ts`.

**Changes:** additive reconciliation fields on GET history; merge reviewable
sessions into Needs your attention; gate download on projected availability;
check delete results; open recoverable candidates in Candidate Review.

**Acceptance:** every reconciliation state is visible without color alone;
restart returns to the same truth; GET requests never mutate artifacts.

### Phase 5 — Candidate Review refinement

**Status:** Complete — focused and full offline gates passed 2026-07-27.

**Files:** modify `CandidateReviewPanel.tsx` and focused projection/UI tests.

**Changes:** projection title/message/actions first; clarify selected,
recommended, approved, and finalizing states; collapse optional taste tags and
secondary evidence; retain every player, preview, path, and action guard.

**Acceptance:** one/two/three drafts are honest; recommendation never looks like
approval; recoverable/finalizing states show their safe actions; invalid drafts
remain visible and cannot be finalized.

### Phase 6 — Responsive, accessibility, visual, and documentation closure

**Status:** Complete — responsive, accessibility, isolated browser, integrity,
restart, and protected-data gates passed 2026-07-27.

**Files:** affected UI components, `src/index.css`,
`src/utils/accessibility.test.ts`, `docs/current-operations.md`, this plan,
`task_plan.md`, `findings.md`, and `progress.md`.

**Changes:** semantic tokens; consistent surfaces, spacing, typography;
narrow-desktop/touch/zoom behavior; focus restoration/announcements;
color-independent status; remove remaining 9px primary text and unnecessary
uppercase/monospace.

**Acceptance:** no usability-impacting overflow; critical keyboard journeys and
WCAG 2.2 AA checks pass; current operations documents the final contract.

**Verification evidence:** the production build passed the required viewport
matrix and 125%/150% zoom-equivalent layouts without usability-impacting
overflow. Keyboard checks covered workspace and candidate tabs, track controls,
the transactional Settings dialog, recovery navigation, and explicit final
selection. Focus restoration, reduced motion, accessible names, live/status
semantics, interaction targets, and active-control contrast passed. A real SSE
stream was established in the isolated browser flow; bounded disconnect and
reconnect behavior passed the mocked controller and presentation contracts.

The isolated two-draft fixture preserved both candidates, finalized only the
person-selected Draft 2, verified the final with FFmpeg/ffprobe and matching
SHA-256 evidence, downloaded byte-identical audio, survived a production
restart, and reconciled into History. No provider request was needed. Before
and after fingerprints for the real library, work directory, and environment
files were byte-for-byte identical.

## Verification gates

Run after every phase:

```powershell
npm test
npm run lint
npm run build
npm run test:production-start
git diff --check
```

Final isolated verification also covers production start with an absent
temporary data root, mocked providers, required viewports and 125%/150%
zoom-equivalents, browser console, WCAG 2.2 AA, critical keyboard journeys,
SSE reconnect, two preserved drafts, explicit approval, verified promotion,
restart restoration, History reconciliation, and protected-data fingerprints.

Live provider tests are not part of this GUI redesign. They require a separate
explicit decision and must remain free-model/synthetic-only.

## Risks and rollback

| Risk | Control | Rollback |
|---|---|---|
| Presentation becomes a second state machine | Pure adapter, no effects, exhaustive truth tests | Revert Phase 1 |
| Config silently applies/disappears | Explicit draft/Save/Cancel tests | Revert Phase 2; schema unchanged |
| Recovery UI mutates protected records | GET-only additive projection and isolated tests | Revert Phase 4 |
| Candidate Review loses evidence/actions | Action checks and multi-draft fixture | Revert Phase 5 |
| Responsive CSS hides controls | Viewport/zoom/keyboard matrix | Revert Phase 6 |
| Build changes ignored `dist` | Fingerprint and isolated production gates | Remove only verified agent-created output |

## Definition of done

The goal is complete only when all phases and gates pass, protected artifacts
are unchanged, every draft remains visible/playable, human approval remains
mandatory, restart restores exact truth, and success appears only for a
verified registered final MP3.
