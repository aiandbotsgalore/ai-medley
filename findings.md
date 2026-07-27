# AI Medley Architect Findings

## 2026-07-26 — Approved autonomous completion audit

- Goal Mode is active for items #3 through #8.
- The current branch contains a large cohesive uncommitted implementation from
  the earlier reliability, AI Best Mix, phrase/vocal, and provider-repair work.
  No tracked or untracked `library/`, `workdir/`, `dist/`, or environment path
  appears in the Git change set.
- The approved implementation must extend existing partial capabilities:
  transition previews and whole-mix audio review already exist; global option
  generation and novelty checks already exist; finalization already appends
  `completed_medley` wisdom and candidate manifests already support append-only
  human `approved` / `changes_requested` evidence.
- The remaining Phase 3 work is registered preview identity, rendered-seam
  evaluation, and user playback of the relevant clips—not a duplicate preview
  renderer or an unbounded provider call per transition.
- The remaining Phase 4 work is bounded global route discovery and stronger
  measurable distance across complete plans—not a second arrangement authority.
- Preference learning must consume explicit append-only human evidence and
  leave historical wisdom readable. Playback and AI recommendation are not
  preference signals.
- Installed `essentia.js` exposes `ChordsDetection`, `ChordsDetectionBeats`,
  `HPCP`, `Key`, `KeyExtractor`, and `TonalExtractor`, so bounded local
  time-varying tonal analysis is feasible without adding a cloud dependency.
- Phase 3 will extend the canonical transition renderer already used by the
  runtime. It currently verifies preview format, sample rate, channels,
  duration, and minimum size, then records only a path and actual timings.
  Candidate manifests preserve `previewPaths`, but not preview hashes,
  transition identity, seam-quality evidence, or restart-safe playable-preview
  metadata.
- Candidate audio already crosses a registered-path allowlist. Transition
  playback should use the same trust boundary: a strict preview artifact in the
  immutable candidate record, path/hash validation when served, and a
  candidate-scoped URL rather than an arbitrary filesystem path.
- Phase 3 now registers one strict preview artifact per resolved transition
  with candidate plan hash, exact transition identity/timing, SHA-256, byte
  size, duration, correction-policy version, correction preset, and local
  quality evidence. Registration and playback both fail closed on path,
  identity, size, or hash disagreement.
- Rendered preview analysis fully decodes bounded 48 kHz stereo PCM and reports
  clipping, silence/gaps, seam-energy dip, loudness jump, spectral shock,
  rhythmic discontinuity, exact-timing drift, and confidence-rated source-vocal
  overlap. Only decode/duration/non-finite/sustained-clipping/almost-silent
  faults block rendering; musical proxies remain advisory.
- Whole-mix review remains the primary cloud listening pass. Bounded targeted
  review can receive at most three registered clips plus their registered local
  facts and offered correction presets; it still cannot invent timestamps,
  sections, commands, or arbitrary corrections.
- The isolated synthetic server workflow passed the new preview render,
  manifest evidence, integrity, range response, and Candidate Review assertions.
  Its later pre-existing live OpenRouter audio-review call returned 402 because
  OpenRouter requires at least $0.50 account balance even for the selected
  catalog-listed `:free` audio model. No credential or balance change was made.

## 2026-07-26 — Phase 2 time-varying harmony and structure

- Analyzer version `local-analysis-v2.3.0` adds at most 240 deterministic
  local chroma windows with estimated key, chord, stability, change strength,
  and explicit confidence. The persisted warning states that local keys and
  chords are estimates.
- The analyzer recognizes deliberate tonal change in a synthetic C-major to
  F-sharp-major fixture and retains more than one confident local label.
- Section entry and exit snapshots use the nearest confident local tonal
  window. Pair scoring compares the outgoing exit to the incoming entry and
  falls back to the whole-track key only for missing/legacy local evidence.
- Structural candidates now rate intro, verse-like, chorus-like, breakdown,
  build, drop, outro, and unknown from bounded local evidence. Candidate
  pruning preserves the best intro, outro, and each recognized role.
- Four-bar phrase boundaries now identify whether they also land on an 8- or
  16-bar hierarchy and receive a bounded ranking bonus.
- Current-analysis validation rejects unbounded/invalid tonal windows and
  invalid structural-role evidence. Old analyzer output remains readable but
  is not reused as current analysis.

## 2026-07-26 — Phase 4 whole-journey planning audit

- Both the general order strategies and AI Best Mix curation still construct
  an order one outgoing edge at a time. Different seeds/objectives provide
  variety, but no component scores the complete route before committing to its
  intermediate choices.
- Existing comparison safeguards are valuable and will be retained:
  arrangement history survives checkpoints, exact option identity is bounded,
  duplicate plans are rejected before rendering, and a second draft must make
  a material order/handoff/section/timing/style change.
- The global optimizer should replace only local route enumeration. It must
  continue selecting from the same registered transition matrix and feed the
  existing strict validated-option authority, provider choice, rendering, and
  three-draft limit.
- Added a bounded complete-route planner with four objectives. It scores
  compatibility, opening quality, whole-route energy shape, pacing, finale,
  duration fit, transition safety, user priority, and distance from prior
  orders. A synthetic greedy trap proves it can reject the strongest immediate
  edge when that choice produces a weaker complete ending.
- General medley strategies and AI Best Mix now consume globally scored routes.
  AI Best Mix still enforces minimum/maximum count plus must/prefer/optional
  choices, but its provider menu now carries the complete-route score
  breakdown instead of an average of greedy next-edge choices.

## 2026-07-26 — Phase 4 completion

- General Automatic strategies and AI Best Mix now use one bounded global
  route planner. It scores complete routes across compatibility, opening,
  energy arc, pacing, finale, actual candidate timing, safety, preference, and
  originality while retaining strict registered transition authority.
- Arrangement option generation now ranks locally valid target-length plans by
  their complete musical journey, then retains a diverse bounded menu for the
  required OpenRouter choice. OpenRouter still cannot combine or edit options.
- Draft originality is a local invariant, not prompt advice. Normalized order,
  transition, section, timing, and character distance must clear a material
  threshold against every earlier arrangement in checkpoint history.
- Synthetic regressions prove the planner escapes a greedy-route trap,
  near-duplicate wording changes score zero, and a third draft cannot repeat
  either of its predecessors.
- Focused planner, curation, intelligence, orchestrator, payload, and
  TypeScript checks passed. The complete mocked `npm test` gate passed, with
  the provider request audit unchanged at 14,361 bytes / 4,779 estimated
  tokens and no live provider call.

## 2026-07-26 — Phase 5 explicit taste learning

- The old historical-success boost treated broad completed-medley wisdom as a
  preference proxy. It has been removed from route scoring; new taste influence
  comes only from versioned human decisions carrying
  `preferenceModelVersion: medley-taste-v1`.
- Candidate Review now records explicit selected or rejected decisions and
  optional reason tags. The preference event snapshots only registered order,
  section-pair, style, duration, and beat-alignment facts—never playback,
  provider recommendations, freeform provider text, or source audio.
- The event store is atomic, backed up, append-only, idempotent, and serialized
  across concurrent sessions. A later decision for the same candidate
  supersedes its earlier scoring effect without erasing either event.
- Active influence is capped at the latest 500 effective candidate decisions.
  Rejection tags scope negative evidence so disliking song order does not
  automatically penalize every transition style. Current track priorities and
  all local musical/safety constraints remain stronger than learned taste.
- Reset appends an explicit boundary; prior feedback remains inactive,
  inspectable history. The preference status API and Configuration UI expose
  active counts, model version, and plain-language explanations.
- Phase 5 passed the complete mocked suite, provider payload audit, release
  route/documentation contract, TypeScript, production build, and an owned-port
  production startup smoke test. No live provider request or original audio was
  used.

## 2026-07-26 — Phase 6 startup verification finding

- The previous production smoke pre-created `AI_MEDLEY_DATA_ROOT`, masking an
  `ENOENT` failure for a valid brand-new configured root. Server-owned
  work/library/audio/checkpoint directory creation is now recursive, and the
  smoke gate deliberately launches against a nonexistent child root.
- An isolated reset boundary persisted across a real production server restart:
  the append-only event remained registered, active influence stayed at zero,
  and no user data or repository artifact was involved.
- Browser verification found no console errors. Configuration exposed the
  versioned zero-feedback model honestly, kept reset disabled with no active
  choices, and stated that playback and AI recommendations do not teach the
  model. Two stale "Direct Gemini" sentences were corrected to describe the
  actual OpenRouter-only Automatic route.
- `npm run test:full` passed the mocked suite, strict schemas, payload audit,
  release contract, isolated synthetic FFmpeg render, registered preview
  streaming, two immutable candidates, mandatory human choice, verified final
  promotion, byte-identical download, persistence/restart checks, and live
  catalog-listed free OpenRouter text/tool plus structured-output routes.
- OpenRouter still rejects live audio review with its account-level 402:
  "This request requires at least $0.50 in balance for audio." The E2E harness
  treats only that exact response as an unavailable external gate and continues
  every deterministic local assertion; other provider errors still fail.

## 2026-07-26 — Medley intelligence upgrade

- The current analyzer already exposes tempo, beat/downbeat confidence, a
  whole-track key estimate, spectral descriptors, energy curves, heuristic
  structural labels, section scores, and a pairwise transition matrix.
- Hook/emotional/structural roles explicitly remain heuristic proxies in the
  current contract.
- `AI Best Mix` currently constructs orders greedily from the best outgoing
  pairwise edge. It does not optimize the complete journey or explicitly
  measure distance from prior draft plans.
- The upgrade will be staged so new optional facts remain backward-compatible
  with old analyses and no protected session artifact needs migration.
- The local analyzer is isolated in `src/engine/localAudioAnalysis.ts`; the
  server route delegates to it. This is safer than adding more signal
  processing directly to `server.ts`.
- `LocalAnalysisV2` already stores beats, inferred downbeats, spectral frame
  summaries, chroma/key, onset density, and structural segments. Phase 1 can
  derive phrase grids and vocal-activity estimates without adding cloud audio
  calls.
- `src/server/analysisContract.ts` binds analyzer/base versions. New fields
  must be optional for reading legacy library entries, while newly computed
  analyses should use a new analyzer version/cache key.
- The active operations contract already guarantees that OpenRouter can choose
  only registered local sections and that older sessions are immutable; the
  intelligence upgrade must extend this authority rather than bypass it.
- `src/engine/localAudioAnalysis.ts` already decodes mono 44.1 kHz PCM and
  computes FFT frames every 0.5 seconds, so phrase and voice-band features can
  reuse one decode/FFT pass rather than invoke a second provider or mutate
  source audio.
- Current downbeats are inferred from the tempo beat list, and segment
  alignment currently accepts proximity to any beat. Phrase alignment needs a
  distinct confidence/fact so it is not overstated as true structural
  recognition.
- The honest local vocal path for Phase 1 is a bounded vocal-presence
  *estimate* from voice-band energy, spectral flatness, tonal concentration,
  and signal energy. It must expose low-confidence/unknown regions and only
  penalize vocal-on-vocal blending when both sides have sufficient confidence.
- Phase 1 data contract will add a four-bar phrase grid (derived from the
  existing beat grid with capped confidence and phase warnings), per-window
  vocal-presence estimates, and per-segment summaries. These are facts about
  the estimator, not claims of lyric or singer recognition.
- Transition scoring will treat missing/low-confidence vocal information as
  neutral. A vocal-collision penalty applies only when both overlapping
  sections are confidently vocal; phrase alignment can raise entry/exit
  quality but cannot make an otherwise unsafe transition valid.

## 2026-07-15 — Repository-wide documentation audit

> Current reconciliation note: the active-document defects listed below were
> the audit inputs. `README.md`, `CLAUDE.md`, the architecture guide and
> diagrams, the plan index, Candidate Review acceptance wording, and the Master
> Plan superseding rules have now been corrected in the working tree. The
> remaining work is historical labeling, payload-experiment archival, and
> verification.

- The tracked `.claude/skills/clean-workdir/SKILL.md` was an active safety
  contradiction: it instructed recursive deletion of every `workdir/` session.
  It is now a read-only audit skill and explicitly forbids wildcard deletion.
- All relative Markdown links resolve across the 45 tracked/current Markdown
  and Mermaid files. Historical references remain available without becoming
  active instructions.
- `npm run test:e2e` is deliberately not a mocked-only command: it discovers a
  catalog-listed OpenRouter audio/tool model whose ID ends in `:free`, generates
  isolated tone fixtures, and performs the audio-review acceptance call. The
  active command documentation now states this explicitly so operators know
  exactly which test scripts access the network.
- The final tracked change set is documentation/instruction material only. It
  changes no application source, dependency, build output, environment file,
  library/workdir artifact, candidate, manifest, final, history, wisdom,
  checkpoint, or protected provider-payload audit artifact.

- `AGENTS.md` and `docs/current-operations.md` now describe the current
  OpenRouter-only Automatic v4 route, bounded provider recovery, immutable
  candidates, mandatory human selection, and verified final promotion.
- At audit start, `CLAUDE.md` incorrectly said Automatic mode used Gemini
  Direct; it is corrected in the current working tree.
- At audit start, the architecture guide and `end-to-end-workflow.mmd` /
  `decision-process.mmd` allowed musical AI approval to flow directly into
  promotion; they now require the human choice.
- At audit start, `task_plan.md` claimed `AGENTS.md` and `.planning/` were
  uncommitted and instructed publishing an already-published implementation
  commit; the ledger has been replaced with the current documentation phase.
- The completed Master Plan's original mocked happy path ends at AI musical
  approval; a dated superseding rule is needed so historical phase text remains
  intact while current acceptance always requires human approval.
- `final_verification.md` and `provider-payload-verification.md` describe
  specific historical sessions and obsolete provider roles but are not clearly
  labeled as historical evidence.
- `repo-context.txt`, `repomix-output.txt`, and `payload-optimization/` documents
  are generated/experimental snapshots containing old Gemini 2.5, context,
  production-specialist, automatic-finalization, and retry descriptions.
- Dated files under `docs/plans/`, `docs/audits/`, `.aider.chat.history.md`, and
  `.planning/debug/` must preserve their original facts. They need clear
  non-authoritative labeling/indexing, not factual rewriting.
- `README.md` and `docs/api-routes.md` are broadly current; the route inventory
  remains contract-tested.
- `docs/plans/README.md` already classified dated plans as historical; its stale
  root-ledger description has now been corrected.
- `docs/plans/candidate-review-experience-plan.md` is complete. Its acceptance
  criterion now requires explicit human selection after AI recommendation.
- The Master Plan is a completed foundation record. Its original transition
  matrix and mocked happy path predate `generating_options` and mandatory human
  choice; a superseding implementation addendum should be added without
  rewriting the original phase record.
- `payload-optimization/PLAN.md` and `README.md` incorrectly say the old payload
  experiment is active/awaiting instrumentation. Two experiment files contain
  only `PLACEHOLDER`; the directory should become a clearly completed archive.
- `.aider.chat.history.md`, `repo-context.txt`, `repomix-output.txt`, and
  `final_verification.md` are untracked local historical/generated artifacts.
  They should receive unmistakable local headers where safe, but should not be
  added to Git merely to make old generated content appear current.
- All seven tracked audit files lack a standard non-authoritative banner; one is
  misleadingly named `current-workflow-root-cause-audit.md` despite describing
  commit `546287cf` from June 23. Standard historical banners are needed.
- Five May plans still begin with imperative execution instructions and three
  other plan/tracker files claim “starting,” “ongoing,” or “draft.” The plan
  index classifies them as historical, but each file should also say so directly.
- `README.md` correctly says Automatic mode requires OpenRouter, but its opening
  sentence blurs Automatic and Manual provider boundaries and omits mandatory
  human selection.

## 2026-07-14 — Candidate Review Experience approval and baseline

- The user approved the Candidate Review Experience implementation.
- Existing server foundations provide Automatic v4 state, candidate manifests,
  append-only reviews, per-session locking, candidate integrity, and transactional finalization.
- `LogPanel` currently renders `Target Achieved` for every state that is not
  `running`, including idle, error, and `manual_review_required`.
- `App.tsx` exposes only a bare approve-and-finalize button for technically valid
  candidates; it has no candidate audio, review reason, comparison, file path,
  or useful empty/recovery state.
- Manual-review data is fetched only when the active orchestration call returns
  `manualReviewRequired`; refresh/restart needs authoritative projection hydration.
- `GET /api/session/:sessionId/state` already returns state plus manifest and is
  the safest compatibility point for a typed UI projection.
- At the 2026-07-14 baseline, user-authored `AGENTS.md` was preserved unstaged
  while overlapping implementation work proceeded. As of 2026-07-15 it is the
  tracked, aligned, authoritative project rule set.


## 2026-07-13 Master Plan completion findings

- Confirmed and fixed a false-failure path: `replayAutomaticSessionIdempotent`
  previously saved its replay record using the revision from before a successful
  state transition. It now rereads the durable state before recording the
  idempotent result.
- Confirmed and fixed a strict-schema path matching reported user failures:
  automatic transition preview metadata was being written into a strict locked
  arrangement, causing the next execution-report validation to reject the app's
  own mutated object. Automatic v4 keeps preview/timing facts in execution
  records; legacy manual behavior remains separate.
- Confirmed and fixed automatic-v4 session classification in server memory so
  candidate rendering uses authoritative transition resolution rather than the
  legacy selection branch.
- The complete mocked v4 acceptance case passed with exact candidate/final
  SHA-256 equality. Test provider audits remain mocked (78 bounded request
  shapes; largest measured request 12,186 bytes / 4,056 estimated tokens).
- Disposable production startup passed after a normal isolated install. The
  `--ignore-scripts` variant is not a valid FFmpeg smoke setup because it
  prevents `ffmpeg-static` from downloading its bundled executable.

## Stabilization continuation — 2026-07-04

- Phase 6 is administratively marked in progress but has no implementation yet.
- Existing exact OpenRouter measurement, automatic Zod schemas, and small payload fixtures are prerequisites only.
- Transactional history, typed provider decisions, config/model discrimination, semantic provenance, shared Gemini/manual budgets, and versioned manual contracts all remain.
- No protected data was touched during the Phase 6 inspection.
- Phase 6 completed with mocked provider-only coverage. Shared budgets reject oversized Gemini/OpenRouter requests before network activity; current automatic facts/candidates and active manual schemas are versioned and authoritative.
- Remaining provider risk is limited to live service behavior and Gemini SDK wire-size variance; neither was tested because paid/live calls are prohibited.
- Phase 9 production smoke reproduced the audit defect in three layers: wrong `.cjs` format, unbundled local modules, then CJS-incompatible `import.meta`. A bundled ESM `dist/server.js` passed on an owned port and temp data root.
- Full Phase 9 closure still requires an explicitly approved clean `npm ci` in a disposable clone/cache; it was not run in this worktree.

## Windows Bluetooth Diagnosis Findings

- Diagnosis started with read-only checks only.
- No driver, service, device, registry, or pairing changes have been made yet.
- Core adapter: `Realtek Bluetooth Adapter`, USB ID `USB\VID_13D3&PID_3556\00E04C000001`.
- Current adapter state after the incident: `OK`, problem code `0`, using `oem70.inf`, Realtek driver `1.1061.2312.2501`, driver date `2024-05-19`.
- Bluetooth services checked: `bthserv`, `BluetoothUserService_*`, `BTAGService`, and `BthAvctpSvc` were all running.
- Focused incident at `2026-05-20 11:49`: System log shows BTHUSB warning ID `3` at `11:49:52` and `11:49:57`: command sent to the adapter timed out and adapter did not respond.
- Same focused incident shows BTHUSB error ID `17` at `11:49:57`: local Bluetooth adapter failed in an undetermined manner and Windows unloaded the driver.
- No nearby System log evidence found for a specific paired-device auth failure at 11:49; earlier iPhone mutual-auth failures around 7:10 are a separate issue.
- The 11:49 issue points to a Realtek Bluetooth adapter / USB transport / driver hang, not just a normal pairing failure.
- Driver store contains the active Realtek Bluetooth driver `oem70.inf` version `1.1061.2312.2501` and an older Realtek Bluetooth driver `oem79.inf` version `1.9.1051.3002`.
- Restart attempt: disabling/enabling the Realtek Bluetooth adapter returned the adapter to `OK`.
- Service restart attempt: `BTAGService` hung in `StopPending`; it was the only service in PID `2088`.
- Killed the stuck `BTAGService` host process and restarted Bluetooth services. Final state: `bthserv`, `BluetoothUserService_cf83d`, `BTAGService`, and `BthAvctpSvc` all `Running`; Realtek Bluetooth Adapter `OK`.
- No fresh BTHUSB System events were found in the final post-reset check window.
- Logan reported Bluetooth remained unselectable/unavailable in Windows UI after the adapter/service reset.
- Checked Windows radio layer: `SWD\RADIO\BLUETOOTH_106838FADD5C` is present, `OK`, problem code `0`, Microsoft generic software-device driver `10.0.26100.2`.
- `RmSvc` / Radio Management Service is running.
- No Bluetooth policy keys were found at the checked PolicyManager/Policies registry paths.
- Restarted Explorer and Settings shell and opened `ms-settings:bluetooth`; device state still reports OK underneath.
- Plug and Play scan and radio-layer disable/enable both hung inside Windows device management and had to be stopped. This suggests the Windows Bluetooth/PnP stack is wedged even though Device Manager-style status says OK.
- Asked to fix without reboot. `pnputil /restart-device` for the Realtek Bluetooth adapter also hung and had to be stopped.
- `DeviceAssociationService` became the clear blocker: stopped/started attempts left it stuck in `StartPending`; Service Control Manager logged event ID `7031` that Device Association Service terminated unexpectedly.
- DISM `CheckHealth` reported: component store is repairable.
- DISM `RestoreHealth` completed successfully.
- After DISM, `DeviceAssociationService` still hung while starting.
- `sfc /scannow` could not proceed because Windows reported a pending system repair requiring reboot.
- Conclusion: no-reboot repair path is exhausted. Windows must reboot to complete the DISM repair before SFC or further service repair can work.

## Local Code Findings

- `src/App.tsx` stores `geminiApiKey` in component state.
- `src/App.tsx` fetches `/api/config` on load and sets the Gemini key from the server response.
- `src/App.tsx` directly creates `new GoogleGenAI({ apiKey: geminiApiKey })` in the browser.
- The main medley loop uses Gemini chat, Gemini tool calls, and Gemini file upload APIs.
- `preAnalyzeLibrary` also uses Gemini file upload and `ai.models.generateContent`.
- `src/components/ConfigPanel.tsx` currently contains model/style/duration/crossfade/custom-instruction settings, but no API key inputs and no provider selection.
- `server.ts` exposes `GET /api/config` with `geminiApiKey` from `process.env.GEMINI_API_KEY || ''`.
- `.env.local` and `.env` were not present when the app was launched.

## OpenRouter Research

- OpenRouter chat completions endpoint is `https://openrouter.ai/api/v1/chat/completions`.
- OpenRouter authenticates with `Authorization: Bearer <token>`.
- OpenRouter schemas are similar to the OpenAI Chat API, with OpenRouter-specific routing/provider fields.
- OpenRouter supports function/tool calling through the `tools` request field.
- OpenRouter supports audio inputs through chat completions using base64 `input_audio` content for compatible models.
- OpenRouter audio files must be base64 encoded; direct URLs are not supported for audio content.

Sources:

- https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request
- https://openrouter.ai/docs/api-reference/overview/
- https://openrouter.ai/docs/guides/overview/multimodal/audio

## Implementation Implications

- Gemini support can stay close to current code.
- OpenRouter support needs an adapter because the app currently uses Gemini-specific chat response shapes and file upload/cache APIs.
- OpenRouter can support audio analysis only if the selected OpenRouter model supports audio input.
- The UI should make provider/model/key state explicit so Logan can switch without editing environment files.

## Implementation Notes

- `src/components/ConfigPanel.tsx` now supports provider switching, provider-specific API key entry, and OpenRouter model entry.
- `src/engine/prompts.ts` now exports both Gemini tool declarations and OpenRouter-compatible tool definitions from one shared tool schema.
- `src/engine/providers.ts` now contains the provider-specific chat and audio-analysis adapters.
- `src/App.tsx` now persists config to local storage, validates the active provider key, routes sessions through the selected provider, and pre-analyzes tracks through the same provider abstraction.
- `server.ts` now exposes both `GEMINI_API_KEY` and `OPENROUTER_API_KEY` through `/api/config` and loads `.env` with `dotenv.config()`.

## Follow-Up Fix Findings

- `listen_to_audio` only handled source library paths. Generated files such as a final medley can now be fetched through `/api/audio-file` with the current session ID.
- `/api/session/finish` previously removed the session work directory immediately after recording the final audio path. That could delete the final output before playback or history download.
- The browser `AbortError` from `audio.play()` can happen when preview playback is paused or switched before the play promise resolves; catching it prevents noisy console errors.
- The repeated `ws://localhost:24678` errors came from Vite HMR websocket retries in this custom Express server setup. HMR is now disabled in dev config.
- The `content.js` and `polyfill.js` internal errors are not from this codebase's source files; those names are typical of browser extensions/content scripts.

## Local-First Cost Findings

- Current pre-analysis sends each unanalyzed full audio file to the selected provider.
- The bundled FFmpeg binary is already present at `node_modules/ffmpeg-static/ffmpeg.exe`.
- Available FFmpeg filters include `astats`, `volumedetect`, `loudnorm`, `ebur128`, `silencedetect`, `showspectrum`, and `showwavespic`.
- Local analysis can reliably cover duration, sample rate, bitrate, peak/RMS/loudness stats, silence regions, waveform peaks, energy curve, and likely usable high-energy sections.
- Installed `music-tempo` locally to improve BPM detection from FFmpeg-decoded PCM without sending audio to an API.
- Local analysis cannot perfectly identify musical key, genre, or subjective mood without either a model or additional specialized audio libraries. It can still provide enough structure to reduce cloud audio calls heavily.
- Best cost-control default: send the model compact local analysis text/JSON and file paths, not raw audio.

## Local Analyzer Verification

- Tested `/api/audio-analysis/local` on an existing library track.
- Result included duration, sample rate, bitrate, mean/max volume, silence region, high-energy candidate sections, and BPM.
- BPM improved from `unknown` to `120` after adding `music-tempo`.
- The analysis response explicitly reports that no audio was sent to an AI provider.

## Export Download Findings

- `MetricsSidebar` uses an `<a download href="/api/audio/:sessionId">` link for Export Output.
- `/api/audio/:sessionId` is also the inline playback route used by the footer audio player.
- If `/api/audio/:sessionId` cannot resolve the MP3, Express returns JSON like `{ "error": "Audio not found" }`; with a `download` attribute the browser can treat that JSON response as the downloaded output.
- The route does not set an attachment filename, so even successful downloads can have an unclear browser-generated name.
- The server already has the latest completed MP3 at `workdir/u6dcusk/final_medley.mp3`, so the fix should separate inline audio playback from explicit MP3 download and make the client reject non-audio responses.

## Medley Intelligence Planning Findings

- Current medley selection has a useful foundation: local duration, sample rate, bitrate, volume stats, silence regions, BPM estimate, energy curve, high-energy candidate sections, style presets, and prompt guidance for energy arc/BPM/transitions.
- Current implementation does not yet have a dedicated medley match scoring engine.
- Hook strength is approximated by high-energy regions, but there is no explicit hook score.
- Transition zones are partially represented by silence and candidate sections, but there is no pairwise transition compatibility matrix.
- Emotional compatibility, contrast, finale strength, vocal intensity, sonic density, and alternate-order tradeoffs are mostly prompt-driven rather than structured/scored.
- Key and lyrical meaning are intentionally weak locally; this is correct unless the user provides lyrics/notes or cloud clip listening is explicitly allowed.
- Highest impact next step is a local scoring layer that creates structured candidate sections and transition-pair scores before the AI plans the medley.
- Best architecture: local signal extraction -> local medley intelligence scoring -> compact structured planning payload -> AI final reasoning -> visible explanation UI.

## Medley Intelligence Implementation Findings

- Added `src/engine/medleyIntelligence.ts` as the local scoring layer.
- The implementation explicitly separates local facts (`kind: local_fact`) from heuristic guesses (`kind: heuristic_guess`).
- Local facts include duration, RMS energy, peak level, silence zones, tempo estimate, dynamic range proxy, brightness proxy, sonic density proxy, and onset-density proxy.
- Brightness, density, onset density, emotional role, hook strength, and finale role are intentionally labeled as proxies/heuristics with warnings because they are not true spectral, lyric, or semantic analysis.
- The design payload uses compact `medley_design_v1` JSON rather than raw audio or long waveform arrays.
- `/api/medley-intelligence/design` can build the design payload from existing `localAnalysis`, so older library items do not require cloud audio to get transition/order scoring.
- `preAnalyzeLibrary` now re-runs local analysis when older tracks have plain analysis text but lack `localAnalysis` or `medleyIntelligence`.
- `listen_to_audio` now runs local analysis first and only sends audio to the selected provider if Logan's config explicitly allows it.
- Runtime check against the local library produced 7 track profiles, 32 transition scores, and 6 order strategies from local data.

## Deep Local Audio Analysis Planning Findings

- Current app has local FFmpeg stats, silence detection, energy curve, high-energy candidates, and `music-tempo` BPM estimation.
- Current app still uses proxies for brightness, density, onset density, hook strength, and emotional role.
- Essentia is an open-source C++ audio/music information retrieval library with Python and JavaScript bindings. Its documentation describes spectral, temporal, tonal, rhythm, BPM, beat, onset, and higher-level music descriptors.
- Essentia.js is a JavaScript/WebAssembly wrapper intended for browser and Node.js music/audio analysis.
- aubio provides command-line and library tools for onset extraction, pitch, beat tracking, tempo, notes, MFCC, and silence/noise detection.
- librosa provides Python tools for spectral centroid, chroma, tonal centroid, beat tracking, and other feature extraction.
- Best first implementation path is likely FFmpeg + Essentia.js in Node because it keeps the app in the existing TypeScript/Node stack.
- Best fallback path is to preserve the current FFmpeg/music-tempo analyzer if the advanced analyzer fails or cannot be installed cleanly.
- Python/librosa can be a stronger scientific fallback, but it adds a Python runtime/dependency management layer and should not be the first choice unless needed.
- Any key/chord/section labeling should remain confidence-scored estimates, not facts, because local MIR algorithms can be wrong on dense rock/metal/cover recordings.

Sources:

- https://essentia.upf.edu/documentation/documentation.html
- https://mtg.github.io/essentia.js/
- https://aubio.org/documentation
- https://aubio.org/doc/latest/
- https://librosa.org/doc/latest/feature.html

## Deep Local Audio Analysis Implementation Findings

- `essentia.js` installed successfully and loads in Node.
- `essentia.js` is AGPL-3.0 licensed. This is acceptable for Logan's local/private use, but it is a license consideration if the app is distributed publicly or commercially.
- Some low-level Essentia WASM calls can throw raw numeric errors on unsuitable/synthetic signals, so the implementation treats Essentia as optional and defensive.
- The reliable core is now FFmpeg decode + internal TypeScript DSP + `music-tempo`, with Essentia availability recorded in the analyzer metadata.
- Added `localAnalysisV2` under the existing local analysis object, preserving compatibility with older `localAnalysis`.
- The live route check against library track `09ffc54c-b8bc-4305-9a85-d28ab4798f88` returned `source=local-ffmpeg-essentia-v2`, `schema=local_audio_analysis_v2`, BPM `128`, estimated key `F major`, 14 V2 segments, 18 local facts, and beat score `1`.
- Medley design after that route check returned 7 tracks, 1 advanced V2-analyzed track, 32 transition scores, and 6 strategies.
- As more tracks are re-analyzed, the design payload will contain advanced facts for more tracks.

## Three-Model Specialist Workflow Findings

- The current application uses one selected model for the entire autonomous loop and changes models only after failures.
- The existing finalization endpoint performs a new FFmpeg render, so it cannot guarantee that a reviewed candidate becomes the final file.
- Current checkpoints require full chat history and use schema version 2.
- Current checkpoint discard deletes only the checkpoint JSON.
- Current render debug files use shared filenames and would be overwritten by later candidates.
- OpenRouter requests already accept an abort signal in the low-level fetch helper, but `ProviderSession.send()` does not expose it.
- The safest migration is to keep the current autonomous loop as the version-2/manual path and add a separate version-3 automatic specialist orchestrator.
- Candidate state needs a server-side atomic manifest because browser state and checkpoints cannot safely authorize file cleanup or final promotion.

## Three-Model Specialist Workflow Implementation Findings

- The full local Medley Design payload was 126,581 UTF-8 bytes and exceeded the new provider limit. The compact specialist handoff is 47,812 bytes; a complete context request with system text and tool schema measured 53,824 bytes and about 17,908 estimated tokens.
- Transition preview execution previously mutated the locked arrangement with runtime fields. Automatic sessions now keep the arrangement immutable and store actual timings, preview paths, and success/failure in authoritative execution records.
- The server now rejects execution reports that do not match the exact transition request and FFmpeg result. A forged preview path returned HTTP 400.
- Real local verification rendered a 57.84-second two-track candidate, recorded its SHA-256 digest, promoted it without FFmpeg, and confirmed the candidate and final MP3 were byte-for-byte identical.
- Repeating finalization returned the existing final output as an idempotent operation.
- Version-3 checkpoints are strict, atomic, sequence-aware, and ignored after the session is recorded as completed, preventing delayed browser writes from recreating a deleted checkpoint.
- Interrupted-session discard removed a registered transition preview and checkpoint while preserving library source audio.
- Browser verification found and fixed a phone-width clipping issue. At 390 x 844 the app now stacks the library, workspace, and metrics vertically with normal page scrolling.
- Browser console verification reported zero errors and zero warnings.
- The initial implementation check occurred before an OpenRouter key was configured; live remote specialist verification has since been completed.
- The first live OpenRouter run exposed a timeout-classification edge case: a timed-out fetch could surface as `AbortError`, which the UI treated as user cancellation. Provider sessions now rethrow the request signal's `TimeoutError` reason.
- The original arrangement handoff was still too large for reliable free-model latency. Keeping essential track facts, one best candidate per directed transition pair, the top eight transition candidates, and four strategies allowed the fallback model to complete.
- Live session `7s66ce77` verified the complete remote chain. Super produced the brief, Ultra timed out during arrangement, Super completed the fallback arrangement, Nex executed production, Ultra approved the full candidate, and Nex finalized it.
- The live candidate scored 85 overall, 88 for transition smoothness, 85 for emotional arc, and 80 for performer identity.
- The approved candidate and final output both contain 25,932,326 bytes with SHA-256 `d56b7b3b1c8b0cf4a8cc0f9c97eb73c11cf6552c22ab6027e2dade7523239d48`.
- Browser playback and HTTP byte-range streaming both work for the completed 648.09-second MP3.
- The existing provider guard measures the complete OpenRouter request object, but tests only cover a synthetic oversized string and do not prove each workflow stage.
- Production provider sessions accumulate assistant tool calls and tool results, so every continuation request must be measured.
- Quality review currently receives the analyzer's raw FFmpeg output and candidate file/debug paths, which are unnecessary payload growth.
- The completed live Context request was locally estimated below the old hard limit, while OpenRouter reported 24,437 prompt tokens. The 16,000 estimated-token regression ceiling is therefore required as safety headroom.
- Exact serialization reduced the four-track Context request to 10,391 bytes and 3,464 estimated tokens; OpenRouter reported 4,154 actual prompt tokens.
- The largest current-library regression request is Arrangement repair at 13,607 bytes and 4,528 estimated tokens.
- The largest live request is Arrangement at 13,553 bytes and 4,509 estimated tokens; the successful fallback reported 6,455 actual prompt tokens.
- The first live verification exposed that removing production preview paths prevented authoritative report validation. The compact production result now retains only the required server-issued preview path and excludes it from Quality Review.
- The full live automatic run completed as session `2oquenv9`; the forced correction run completed as `payload-correction-live`.
- Both live final files are byte-for-byte identical to their approved candidates.

## Local-Only Security Findings

## Phase 9 Clean-Install Finding

- The production package installed and started cleanly, but the first disposable full test run exposed a hidden test-data dependency: `providerPayloadAudit.test.ts` read the main repository's `library/db.json` and `library/wisdom.json`.
- Replacing those reads with deterministic synthetic track intelligence made the suite portable and ensured payload verification cannot depend on or inspect protected user library data.
- The disposable G:-only install then passed all tests, lint, build, and owned production startup without live provider calls.

## Phase 10 Runtime Accessibility Findings

- A disposable G:-only Playwright 1.61.1 + axe-core 4.12.1 harness ran against system Chrome with a disposable profile, mocked local API responses, and all non-local requests blocked.
- The first matrix passed 43/47 checks. Runtime failures were limited to: WCAG AA contrast in the workshop/configuration views, sub-44px core controls, upload progress disappearing while the POST is pending, and the corresponding missing progressbar announcement.
- Keyboard tab behavior, modal focus trap/restore/Escape, accessibility-tree names, form labels, history/reorder actions, narrow/zoom-equivalent layouts, reduced motion, refresh recovery, two-tab state isolation, alerts/status, and no-provider/no-unexpected-API checks passed.
- The app repeatedly attempts Google Fonts at runtime; the harness blocked every attempt. Removing this external request would improve offline determinism and eliminate avoidable console noise.
- The corrected Playwright/axe matrix passed 47/47 and no longer attempted Google Fonts after switching to local system font stacks.
- The first Lighthouse run generated a 0.98 accessibility report with one heading-order failure (`h1` followed by the upload `h3`). Its cleanup returned EPERM, and inspection showed audit renderer processes parented to the pre-existing personal Chrome singleton despite Lighthouse's temporary folder. No account or external site was accessed, no personal process was terminated, and this launch pattern must not be repeated; any rerun requires an explicit new G:-only `--user-data-dir`.
- Changing the upload heading to `h2` closed the final Lighthouse audit. The explicit G:-profile report scores 1.00 with zero failures. Lighthouse still reports `EPERM` while deleting its separate G: temp folder after writing the report; this is a harness cleanup defect, not an accessibility failure, and the disposable evidence is retained.

## Phase 11 Dependency and Documentation Findings

- `@google/generative-ai` is declared in package/lock but has no import, require, dynamic import, config reference, script reference, or runtime use anywhere outside its own declarations. Active Gemini code consistently imports `@google/genai`, so the old SDK is the one proven dead duplicate.
- Current README is partly updated but still recommends `npm install`; AGENTS/CLAUDE describe Gemini-only behavior, `dist/server.cjs`, unrestricted shell behavior, and a Gemini default that are no longer executable truth.
- `.env.example` contains obsolete AI Studio/`APP_URL` guidance, but environment files are explicitly protected for this task. Current environment variables must therefore be documented in a non-environment authoritative operations document without editing `.env.example`.
- Executable environment inputs are `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `PORT`, `AI_MEDLEY_DATA_ROOT`, and `NODE_ENV`; production output is bundled ESM `dist/server.js`, bound to `127.0.0.1`.

- The server previously listened on `0.0.0.0`, which exposed the app and its powerful local file and command endpoints to the local network.
- The server previously used unrestricted CORS, which allowed any website origin to call the API when it could reach the server.
- Binding to `127.0.0.1` removes local-network access while preserving normal use through `localhost`.
- Local-origin validation now accepts the app's HTTP port on `localhost`, `127.0.0.1`, and IPv6 loopback only.
- Mutating requests with a cross-site browser signal are rejected even when the request omits an Origin header.
## 2026-07-10 — Empty library diagnosis

- Active `library/db.json` contains an empty JSON array, which is why the UI
  has no source tracks.
- `library/db.json.bak` contains one record and `library/db.backup.json`
  contains four, but all referenced audio files are absent. They must be
  preserved as evidence, not restored as broken entries.
- `library/audio/` contains three intact orphaned MP3s. The recovery path is to
  reconstruct valid library metadata from those existing files without deleting
  or changing any source audio.
# 2026-07-11 — End-to-end medley workflow audit

- The starting worktree is intentionally dirty with prior in-scope workflow
  changes. Preserve and audit them in place; do not reset or overwrite them.
- Current uncommitted areas include library recovery/per-mix selection,
  OpenRouter preflight/config UI, model fallback, candidate transition
  sanitization, documentation, and planning records.
- The full offline test script already covers most workflow boundaries with
  direct TypeScript test executables; provider tests are mocked and must remain
  offline.
- Baseline `npm test` passes (78 provider-payload request shapes audited); no
  real provider call was made. Baseline `dist/` SHA-256 fingerprints were
  captured before any controlled build.
- Confirmed high-impact selection failure: `runAutomaticWorkflow` supplies a
  `sessionId` to `/api/medley-intelligence/design`, and that route selects the
  entire persisted library whenever `sessionId` is present. The selected UI
  subset is therefore discarded before automatic context/arrangement work.
- Confirmed false-failure path in Manual mode: after candidate promotion sets
  the UI to completed, the loop still makes one more provider request to report
  the tool result. If that unnecessary request fails, the outer catch changes
  the already-completed run to `error` even though the final MP3 exists.
- Confirmed retry-state failure in Manual mode: tool execution exceptions
  increment the failure streak, but the batch unconditionally resets that
  streak before the next model turn. Repeated invalid tool output therefore
  cannot reach the intended fallback threshold.
- Confirmed SSE recovery gap: the server emits a connected snapshot and keeps
  a replay journal, but the client ignores the snapshot and creates reconnect
  URLs without the last event ID. A reconnect can miss progress/completion and
  leave UI state behind server state.
- Confirmed candidate transaction gap: rendering renames the `.part` output to
  immutable `candidate-NNN.mp3` before strict manifest registration. A
  registration/write failure preserves an unregistered MP3 but reports that no
  medley was written; the next correction attempts a new render instead of
  recovering the completed candidate.
- Confirmed final overwrite risk: if `medley_final.mp3` exists but the manifest
  write was interrupted, promotion blindly replaces the path. It should recover
  an identical file and reject a different pre-existing file.
- Confirmed retention violation: successful finalization calls
  `cleanupRejectedCandidates`, silently deleting non-selected candidate audio
  and diagnostics. Candidate artifacts are protected and should be preserved.
- Confirmed wisdom attribution bug: both legacy and candidate finalization
  recorded only each transition's `fromTrackId`, omitting the final destination
  track. Completion wisdom now records the unique union of both endpoints.
- Final verification passed: full `npm test` (including 78 mocked/offline
  provider request shapes), `npm run lint`, `git diff --check`, controlled
  `npm run build`, and isolated `npm run test:production-start`.
- The controlled build was restored exactly: all four baseline `dist/` paths,
  sizes, and SHA-256 hashes match the pre-build snapshot.
- Isolated runtime smoke used three generated 24-second WAVs and a temporary
  `AI_MEDLEY_DATA_ROOT`: three uploads succeeded, only two selected tracks
  entered server-authoritative design, FFmpeg rendered and registered
  `candidate-001`, and final promotion produced an exact candidate/final hash
  match. The owned server and temporary root were removed afterward.
# 2026-07-11 — Release-plan reconciliation

- Git is active at `G:/ai-medley--main` on `payload-optimization`; the archived
  “not a git repository” statement was historical.
- `dist/`, `.env*`, `workdir/`, and `library/audio/` are ignored, but protected
  library JSON files and several old workdir artifacts are already tracked.
  Safe correction requires explicit user-authorized index-only de-tracking plus local
  hash verification; ignore rules alone are insufficient.
- `npm test` invokes the provider payload audit and Phase 34 security suites.
  The active plan now names them explicitly and adds a canary secret-leak gate.
- Historical payload coverage was 117 requests; the current bounded two-model
  roster produces 78. The 16,000-token regression target and 24,000-token/
  100-KiB hard limits remain authoritative.
- `dist/` is ignored and untracked. Future release builds should run in a
  disposable copy rather than repeatedly mutating/restoring workspace `dist/`.

# 2026-07-11 — Release verification findings

- React Strict Mode can invoke functional state updaters more than once. The
  prior library refresh path mutated selection refs inside such an updater, so
  a normal initial refresh could show `0/3 selected`. Selection reconciliation
  now happens before the updater and commits state/ref authority together.
- Vite middleware mode still injects its client when HMR is disabled, and the
  client can fall back to port 24678. Express and Vite now share one Node HTTP
  server, keeping dev HMR on the owned loopback listener without a stray socket.
- Clean mocked browser acceptance completed Automatic Specialist Team mode with
  exactly two selected tracks, truthful completed state, history, and download,
  with zero console errors. Manual completion/no-post-final-provider behavior,
  fallback, correction, resume, and SSE branches are covered by focused mocked
  contract tests rather than paid/live calls.
- The current payload matrix contains 78 requests because the bounded roster is
  two models rather than the historical three-model/117-request matrix. The
  largest current request is 12,964 bytes / 4,314 estimated tokens, below the
  16,000-token regression target and hard pre-network limits.
- Disposable install/build/start and the real-FFmpeg synthetic end-to-end test
  passed. No real provider request was made. Protected data remained unchanged:
  489 stable hashes match, with the same complete 491-path inventory.

# 2026-07-12 — Protected source-audio integrity blocker

- A post-gate comparison detected two library source MP3s whose SHA-256 and
  length no longer match the release baseline. Both are valid MP3s and are 521
  bytes longer; the appended bytes do not begin with standard ID3/TAG metadata.
  The UUID files are untracked and have no Git history, so Git cannot recover
  their earlier bytes. A bounded read-only exact-name `G:` search found no
  duplicate before it was stopped to avoid an unbounded scan. The source of the
  mutation remains undetermined, and release handoff must remain blocked until
  the current bytes are explicitly accepted or a verified backup is supplied.

# 2026-07-13 — Candidate registration diagnosis

- The visible Automatic Specialist Team error belonged to preserved session
  `bknfa639`. Its candidate MP3 and validation sidecar exist, but its manifest
  does not. The server error sidecar records a `ZodError` rejecting exactly
  `_resolvedFromExitSec` and `_resolvedToEntrySec` inside two
  `resolvedTransitions` objects during recovery.
- The initial registration path already removed those internal render-only
  fields, but `recoverUnregisteredRenderedCandidate` parsed the sidecar directly
  with the strict schema. Applying the existing narrow sanitizer before that
  parse restores recoverability without allowing arbitrary extra keys.
- The real preserved session was not retried, rerendered, or mutated during
  diagnosis. The regression uses a temporary candidate artifact and reproduces
  the exact scratch keys.

- A server restart loaded that first fix. The next error was different: the
  persisted candidate was execution version 4 while the resumed checkpoint had
  version 6, so the existing exact-version guard refused recovery. The candidate
  and resumed report have identical audio-affecting transition facts, proving
  the MP3 represents the same planned medley. Recovery now accepts that narrow,
  verified older-attempt case only; it still rejects different transitions.

# 2026-07-13 — Correction-limit root cause

- The candidate was not rejected because recovery failed. Its deterministic
  timeline is 493.6 seconds (about 8 minutes), while the saved project target is
  240 seconds (4 minutes). The candidate quality gate correctly refused approval.
- The prior workflow sent this arrangement-level failure back to the production
  specialist three times. Production can alter execution details but cannot
  shorten the locked section boundaries, so the same failure repeated until the
  correction limit. Arrangement validation now estimates the exact render
  timeline from the selected sections and final tail, then rejects a plan outside
  the requested duration tolerance before rendering.
- The Vite WebSocket console line is only the browser's development auto-refresh
  connection retry during server restart; it is separate from candidate rendering
  and finalization.
- A 5% target-duration tolerance made a 260-second result fail a 240-second
  request despite being only 20 seconds over. The gate now uses a 10% tolerance,
  while still rejecting the 493.6-second candidate. Arrangement payloads retain
  a compact per-track-pair best-score and earliest-exit choice so the model can
  select a valid shorter transition without inventing timestamps.

# 2026-07-13 — Invalid-arrangement and timeout fallback

- The reported transition-ID mismatch and 72.8-second result occur during the
  arrangement specialist's repair output, before FFmpeg. The AI was changing
  locked transition facts while attempting to repair the plan. A provider 504
  is a separate availability failure at the same request.
- The provider-free fallback uses only analyzed, authoritative
  local transition candidates and chooses a target-matched combination before
  any production or FFmpeg work begins.
- The fallback rethrows cancellation so stopping a session cannot start a local
  plan in the background. Resumed plans are revalidated using the saved target;
  an old invalid plan is replaced locally before it can call a provider or
  reach FFmpeg.

# 2026-07-13 — Cross-drive upload failure

- Multer stages browser uploads in the Windows temp directory (`C:`), while
  this workspace's library is on `G:`. The upload route used `renameSync`,
  which Windows rejects across drives with `EXDEV` before any library entry is
  written.
- Upload transfer now uses rename when possible and falls back only for EXDEV:
  exclusive copy to the intended new library path, then removal of the source
  temporary file. A failed temporary-file removal rolls the new copy back, so
  an unregistered library file is not silently left behind.

# 2026-07-13 — Missing context tool call

- The reported `Expected tool call submit_project_brief` error occurs before
  arrangement or rendering: an OpenRouter model returned ordinary text (or no
  call) where the context stage requires a structured project-brief tool call.
- Automatic mode now uses a provider-free project brief after its context-model
  fallbacks fail. It copies the current locally analyzed track facts and
  sections exactly, uses the best locally ranked order when available, and is
  validated against the same session facts before it is saved.

# Master Plan Phase 0 — Baseline audit

- Baseline branch is `payload-optimization` at `1268448`; working tree and
  index were clean before this master-plan work began. Protected fingerprints
  were written only to the operating-system temporary directory under run ID
  `ff012373-8768-4e32-9413-f7902dafa868`.
- `.gitignore` excludes `library/`, `workdir/`, `dist/`, and `.env*`. No
  cleanup, reset, or source-audio mutation was performed.
- The current test suite predominantly uses OS-temporary roots and the
  production smoke sets an isolated `AI_MEDLEY_DATA_ROOT`. The provider-payload
  audit also writes its generated report outside the workspace.
- The current automatic implementation still contains context and production
  provider calls in `src/engine/specialistOrchestrator.ts`. This is a known
  master-plan gap for the later deterministic v4 phases, not something Phase 0
  changes.

# Master Plan Phase 1 — Schema definitions

- Added isolated `automaticWorkflowV4` Zod contracts without changing current
  v3 runtime persistence. The contracts distinguish `schemaVersion: 1` from
  `workflowVersion: 4`, include monotonic `stateRevision`, idempotency records,
  design/arrangement records, append-only review evidence arrays, and manual
  review state.

# 2026-07-14 — Candidate Review Experience final audit

## Prioritized confirmed issues

1. **Rendered drafts became a dead end.** The server had authoritative manifest
   evidence, but React exposed no complete, recoverable review projection. A
   rendered MP3 could therefore exist while the UI showed a generic error or
   misleading completion. The new projection preserves every draft and derives
   legal actions from state, append-only evidence, path/size/SHA integrity, and
   finalization-journal truth.
2. **Automatic correction could waste candidates.** Provider output was not
   bound tightly enough to one exact server-offered correction. Automatic v4 now
   accepts one named preset for one named transition, rejects duplicate plan
   hashes, caps the session at one original plus two distinct corrections, and
   never auto-deletes an earlier candidate.
3. **Final success was insufficiently strict.** Promotion verified bytes but did
   not prove the promoted MP3 could be fully decoded before committing history,
   wisdom, and completion. Finalization now adds full FFmpeg decode verification
   inside the resumable transaction and the UI reports success only from the
   completed, integrity-verified journal.
4. **Refresh could hide work.** Startup recovery depended on checkpoints and the
   first static recovery route was shadowed by `/api/session/:id`. The route is
   now `/api/sessions/reviewable`; unfinished drafts and verified finals restore
   from authoritative state even after checkpoints are gone. Recovery is now a
   startup-only effect, so a later checkpoint refresh cannot reopen an old final
   after the user explicitly chooses New session.
5. **Provider failure could silently lower musical quality.** Automatic
   arrangement failure no longer renders a deterministic substitute. The user
   gets Retry, Change Model, or Cancel before any candidate is rendered; a later
   audio-review failure preserves the rendered draft in Candidate Review.

## Safety evidence

- All implementation tests used OS-temporary `AI_MEDLEY_DATA_ROOT` locations;
  browser acceptance finalized only generated six-second fixture MP3s.
- The old Phase 0 fingerprint was created before later real app activity. Its
  current delta is limited to history/wisdom projections, session
  `xok0d0ee/candidate-001-error.json`, and the removed `xok0d0ee` checkpoint.
  Those protected artifacts were neither used nor modified by this task.
- The configured OpenRouter key appears in neither the scoped diff nor the
  isolated production build. `.env` and `.env.local` remain ignored/untracked.

## 2026-07-27 — GUI/UX redesign audit

- Automatic v4 state, the candidate manifest, Candidate Review projection, and
  finalization journal already provide strong truth. The primary UX defect is
  fragmented translation across the header, phase bar, logs, metrics, sidebars,
  and component-local inference.
- Candidate Review is the strongest existing surface and is the quality floor.
  Library preparation, progress, Settings, and History need the largest change.
- Critical findings are broad client-owned readiness/completion wording,
  History’s missing reconciliation view, and false Configuration Apply
  semantics.
- OpenRouter credential presence is labeled READY without preflight proof, and
  FFmpeg is hard-coded READY. The redesign uses exact configured, online, and
  verified language.
- Responsive behavior relies mainly on one `md` breakpoint. Fixed sidebars,
  nested scrolling, and compact status strips are weak at narrow desktop and
  zoom-equivalent widths.
- The design is a calm “Mastering Desk”: non-navigational Session Tape, Copper
  creative emphasis, Tide reserved for verified/safe evidence, sentence-case
  typography, and diagnostics behind a disclosure.
- The isolated blank-credential server was stopped. Browser-control bootstrap
  was blocked by a CommonJS/ESM boundary outside the repository; the user’s
  package file was not changed.

## 2026-07-27 — GUI/UX redesign release closure

- The responsive shell now keeps the Library beside the workspace only at the
  `lg` breakpoint and stacks it below that point. Exact production-build checks
  passed at 1280×720, 1366×768, 1440×900, 1920×1080, 2560×1440, and the
  125%/150% zoom-equivalent widths without document or primary-workspace
  horizontal overflow.
- The last accessibility defects found in the release audit were low-contrast
  technical labels, a short Advanced controls target, and 32px Library
  reorder/remove targets. They now use semantic text tokens and 44px
  interaction areas. Candidate Review and Production restore focus to their
  primary heading only when focus would otherwise be lost.
- Keyboard verification covered workspace tabs, candidate roving tabs,
  Settings focus trap/Escape/opener restoration, track selection and actions,
  History recovery, and human final choice. Reduced-motion emulation removed
  effective transition/animation duration. Active controls passed the
  contrast audit; the one dimmed credential-save result was a disabled,
  inapplicable control.
- The isolated two-draft browser fixture proved both immutable drafts remained
  visible, Draft 2 was chosen by a person, the promoted final decoded for 6.0
  seconds, and its manifest/final/download SHA-256 values and byte lengths
  matched. Restart restored the same final and History reconciliation.
- A production browser run established the real session SSE request and showed
  truthful bounded production progress. The local design validator rejected
  the synthetic long-track arrangement before any OpenRouter request.
  Disconnect/reconnect state transitions remain covered by the isolated mocked
  SSE controller and workflow-presentation contracts.
- The documented browser helper initially inherited a user-level ESM package
  boundary. A temporary `package.json` under the OS temp directory set only
  that helper directory to CommonJS; it was removed immediately after
  initialization. The user-level package file was never touched.
- Real protected fingerprints were identical before and after verification:
  library 21 files / 47,061,717 bytes, workdir 736 files / 1,473,081,626
  bytes, and environment files 3 files / 741 bytes, with the same SHA-256
  tree digests.
- The isolated synthetic fixture directory remains under the OS temp directory
  because the command policy rejected recursive deletion before execution.
  It contains only generated test audio/state, is outside the repository and
  protected data roots, and has no listening server.
