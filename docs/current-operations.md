# Current Operations Contract

This document describes the executable application after the 2026-07 stabilization work. Dated plans and audits remain historical evidence; when they conflict with this document or code, current code and its contract tests are authoritative.

## Supported environment

- Node.js `>=20 <27` on Windows.
- npm uses the committed lockfile. Use `npm ci` for a clean install.
- FFmpeg is supplied by `ffmpeg-static` and validated during server startup.
- The server binds only to `127.0.0.1`; the default `PORT` is `3000`.
- Production is bundled ESM. `npm run build` emits `dist/server.js`, and `npm run start` runs that file.

## Install, run, and verify

```powershell
npm ci
npm run dev

# Mocked core and contract tests (no provider calls):
npm test
npm run lint

# Explicit live integration gates: catalog-listed OpenRouter :free models,
# generated prompts/audio, and isolated temporary data only:
npm run test:e2e
npm run test:openrouter-free-live

npm run build
npm run test:production-start

npm run start
```

`npm run lint` is TypeScript checking (`tsc --noEmit`), not ESLint. `npm run clean` is guarded and can remove only this repository's `dist` directory; it must never be pointed at library or workdir data.

`npm test` is the complete mocked provider gate. `npm run test:e2e` is
deliberately live for its audio-review step and `npm run
test:openrouter-free-live` is deliberately live for tool and strict structured
output contracts. Both live scripts query OpenRouter's current model catalog,
reject any model ID without the `:free` suffix, use synthetic data only, and
write application artifacts only under an isolated operating-system temporary
root. `npm run test:full` runs the mocked suite followed by both live gates.

## Environment variables

The server reads variables from the process environment and loads git-ignored `.env.local` before `.env`. Do not commit secrets.

| Variable | Behavior |
|---|---|
| `OPENROUTER_API_KEY` | Required server-managed credential for Automatic v4 (when using OpenRouter); also available to Manual Model mode. |
| `CHEAPER_INFERENCE_API_KEY` | Optional server-managed credential (`ci_live_...` or `ir_live_...`) for connecting to LLMs through the CheaperInference OpenAI-compatible gateway (`https://api.cheaperinference.com/v1`) in Automatic or Manual Model mode. |
| `OPENROUTER_LIVE_TEST_MODEL` | Test-only override used by the isolated end-to-end test. It must end in `:free`; the test discovers a currently listed free OpenRouter model that accepts audio and tool calls, then sends it only a generated test MP3. Never set this for normal app use. |
| `OPENROUTER_LIVE_STRUCTURED_TEST_MODEL` | Optional test-only override for the strict structured-output OpenRouter contract check. It must end in `:free`; normal app runs ignore it. |
| `GEMINI_API_KEY` | Server-managed credential enabling **Gemini Direct (`gemini-decision-1` Decisions API)** for Automatic audio listening reviews (whole mix + parallel transition clips) as well as explicit Manual Gemini mode. |
| `PORT` | Optional integer from 1–65535; defaults to `3000`. Invalid values fail startup. |
| `AI_MEDLEY_DATA_ROOT` | Optional isolated persistence root. Defaults to the repository working directory. Its `library/` and `workdir/` children hold persistent state and session artifacts. |
| `NODE_ENV` | `production` serves the built SPA and suppresses development stack details; other values use Vite middleware. |

Browser-entered API keys are memory-only unless the user explicitly selects **Save on this computer** for an OpenRouter key. That action writes the credential to the git-ignored server file `.env.local`, switches the browser to the server-managed credential sentinel, and never stores or returns the secret through browser configuration. The browser calls same-origin server provider proxies; server-managed credentials remain server-side. Provider failures are categorized and retries/fallbacks are bounded.

## Workflow and model configuration

New Automatic Specialist Team sessions use workflow version 4. The version is
pinned when the session is created: a v4 session never silently becomes v3,
and a v3 checkpoint is preserved rather than resumed as v4.

- Mode: **Automatic Specialist Team**.
- Provider: OpenRouter through the local server.
- Local audio analysis.
- Local phrase-grid inference and confidence-gated vocal-presence estimation.
- Bounded local harmonic timelines with estimated key/chord/stability evidence
  at each candidate section's entry and exit.
- Confidence-rated intro, verse-like, chorus-like, breakdown, build, drop,
  outro, and unknown structural roles.
- Bounded complete-route planning across compatibility, opening, energy arc,
  pacing, finale, target duration, safety, preference, and originality.
- Versioned local taste learning from explicit Candidate Review selections and
  rejections only.
- Style: smooth transitions.
- Target: 10 minutes; crossfade: 5 seconds.
- Manual capability: `contained`.
- Manual OpenRouter and Gemini choices remain independently configurable.

Automatic v4 has a deterministic local brief and deterministic FFmpeg
execution compiler. It makes **no context-brief provider request** and **no
production/tool-execution provider request**. Provider use is limited to a
constrained arrangement decision and an audio-aware candidate review;
corrections may only choose explicitly permitted local presets. Provider
failures are recorded without exposing credentials. A Pro arrangement failure
stops before rendering and offers Retry, Change Model, or Cancel rather than
silently producing a local substitute. An audio-review failure preserves the
rendered candidate and opens Candidate Review.

Automatic OpenRouter tool requests expose exactly one tool and use
`tool_choice: "required"`, followed by strict local schema and authority
validation. If the tool wrapper is rejected or absent, arrangement recovery
uses strict JSON Schema output with Response Healing and
`provider.require_parameters: true`. This recovery is still locally validated
before any plan can be stored or rendered.

The remaining constrained provider decisions use the fixed roster:

| Role | Primary model |
|---|---|
| Arrangement (text-only) | Configured provider (`CheaperInference` or `google/gemini-3.1-pro-preview` via OpenRouter) |
| Whole-mix & parallel transition-clip audio review | `gemini-decision-1` via Gemini Direct Decisions API (`/v1beta/decisions`) when `GEMINI_API_KEY` is configured; falls back to `google/gemini-3.1-pro-preview` via OpenRouter |
| Targeted transition-clip review after a rejection | `gemini-decision-1` via Gemini Direct Decisions API (falls back to `google/gemini-3.1-pro-preview` via OpenRouter; `google/gemini-3.8-flash` is only a cheaper challenger and is not used by default) |

Listening reviews (whole mix and transition clips) run through **Gemini Direct (`gemini-decision-1`)** when `GEMINI_API_KEY` is configured—scoring the complete rendered mix and every registered transition clip in parallel with zero output tokens and `choice` options locked strictly to the transition's server-authorized correction presets—or through **OpenRouter** when `GEMINI_API_KEY` is absent, when OpenRouter is explicitly requested (`provider: "openrouter"` or `:free` live test mode), or as a transparent fallback if Gemini Direct is unavailable. The server sends a small in-memory mono 64 kbps MP3 listening copy (`src/server/reviewAudioEncoder.ts`) and never modifies the registered candidate file. CheaperInference cannot accept audio and is refused for listening review. Each audio review verifies that audio tokens arrived and records provider, model, latency, attempts, and cost.

The person may choose the song the medley starts with (`openingTrackId` in the design's user constraints). The server keeps it only when it names a selected track. The journey planner then starts every journey with it (and never leaves it out of an AI Best Mix pool), and arrangement validation rejects any plan whose first track differs. If no valid arrangement can start that way, the run stops with an explicit message instead of changing the choice.

The whole-mix approval has no silent model fallback. Provider text requests are rejected before network access above 100 KiB or 24,000 estimated input tokens, with a 16,000-token regression target. OpenRouter text responses are explicitly limited to 8,192 tokens in both the client request and server proxy so the provider never reserves a model's much larger theoretical output window for a compact arrangement artifact. One bounded transport retry handles HTTP 429 or 503 and may honor at most 60 seconds of `Retry-After`.

Before a new transition preview is accepted, the server measures the exact
outgoing and incoming audio windows. It attenuates only the louder side, never
boosts a quiet source, and uses non-collapsing fade curves. The same measured
gains are held during the full-render crossfade and eased back to the original
level outside the handoff. An audible gap, severe center-energy collapse, or
greater-than-six-decibel side-to-side jump is a blocking failure rather than
an advisory warning. A resumed execution made under an older blending policy
must rerun its preview before it can produce a new draft; already registered
drafts remain immutable and reviewable.

After local technical checks pass, Automatic v4 sends the rendered candidate MP3—not original library audio—to OpenRouter for a whole-mix review. A rejected candidate may send at most three registered transition previews through OpenRouter to Gemini 3.1 Pro for a focused correction choice. Each new Automatic preview is fully decoded and registered with its transition identity, plan hash, actual timing, byte size, SHA-256, duration, render-policy version, measured attenuation, correction-policy version, and bounded local seam metrics. Only those verified clips and facts can enter targeted review. Audio is sent as base64 through OpenRouter's audio-input contract; no temporary Google Files API artifact is created. The original library tracks and all local candidate artifacts remain local and are never removed by this review step.

Automatic v4 renders an initial candidate and requests one distinct,
constrained arrangement option for side-by-side human comparison after it
passes the local and whole-mix checks. If the first candidate passes local
technical verification but its OpenRouter audio review is unavailable, the
workflow still attempts that constrained comparison option; an unavailable AI
listener must not, by itself, reduce Candidate Review to one draft. It never
promotes either draft automatically.
Targeted corrections may use only the remaining candidate capacity, up to the
hard limit of three preserved drafts. The server offers exact, versioned
correction presets; the provider can select one offered preset for one named
transition but cannot invent timestamps, change several transitions, or repeat
an identical plan. A normalized local distance measure compares order,
transition authority, sections, timing, and transition character against every
earlier arrangement; a near-duplicate fails before rendering. Every earlier
candidate remains registered and visible.

### AI Best Mix alternative

Configuration exposes **AI Best Mix** as a separate automatic strategy. The
default **Automatic** strategy is unchanged and continues to use every selected
track. In AI Best Mix, checked library tracks form a candidate pool; unchecked
tracks are excluded, while each pooled track may be marked Must include,
Prefer, or Optional. Minimum and maximum subset sizes are explicit controls.

Local analysis builds bounded, connected subset/order options using measured
tempo, 4/8/16-bar phrase hierarchy, confidence-gated vocal collision risk,
section-local harmonic confidence/stability, structural-role estimates,
energy, transition compatibility, and risk. The route planner evaluates a
complete opening-to-finale journey rather than greedily choosing the strongest
next handoff. OpenRouter
must choose exactly one of those complete options through the required
`select_ai_best_mix` tool (or the existing strict JSON-Schema recovery path);
it cannot add, remove, or reorder IDs. Only the chosen subset is then registered
as the new automatic session, so the existing authority, rendering, review,
candidate-preservation, and finalization contracts remain unchanged.

AI Best Mix aims to fill the three-draft limit with materially different safe
arrangements. Its local option menu represents smooth journey, dynamic arc,
and tasteful contrast objectives, with explicit complete-route compatibility,
opening, arc, pacing, finale, duration-fit, safety, preference, and originality
scores. A later draft must clear the local measurable distance threshold
against every earlier plan by changing track order, handoffs, sections, timing,
or transition character; notes-only and near-duplicate plans are rejected.
Arrangement history is stored in the checkpoint so resume cannot unknowingly
repeat an earlier draft. If three safe distinct plans do not exist, every
completed draft is preserved and the workflow explains that it could not
create another option.

### Explicit taste learning

Candidate Review offers two explicit human signals: **Use as Final** and **Not
My Taste**. Optional reason tags cover transition smoothness, energy journey,
song order, section choices, opening, ending, originality, vocal separation,
and pacing. Playing audio, switching drafts, leaving a draft open, or receiving
an AI recommendation never creates preference evidence.

The append-only `taste-preferences.json` store uses model version
`medley-taste-v1`. Each feedback event records only the candidate's registered
order and transition facts plus the explicit decision and tags; it stores no
audio or provider text. If a person changes their mind about one candidate,
the latest explicit decision controls scoring while every earlier event remains
preserved. At most 500 current decisions influence the model.

Learned taste is a small tie-breaking component of complete-route scoring.
Current-session Must/Prefer choices remain stronger, and learned taste cannot
override transition authority, compatibility, safety, target duration, or
technical validation. Configuration shows active selected/rejected counts,
the model version, and a plain-language influence summary. **Reset learned
taste** appends a reset boundary for future arrangements; it never deletes or
rewrites earlier feedback, sessions, drafts, or finals.

## Browser experience and presentation truth

The browser presents the runtime as a calm production workspace. It does not
own a second workflow state machine. A pure presentation adapter translates
the authoritative session status, Candidate Review projection, final
integrity evidence, SSE connection state, and bounded client activity into the
current heading, explanation, tone, and non-interactive **Session Tape**. The
Session Tape is orientation only: it cannot advance the workflow or create an
artifact.

The primary workspaces follow these rules:

- **Preparation** leads with selected source tracks, workflow, mix brief, and
  exact readiness. **Create medley drafts** is enabled only while the local
  engine is online, provider configuration is present, at least two tracks are
  selected, and no upload or run is active. “Configured” never means a
  provider request has succeeded, and “online” never means an MP3 exists.
- **Settings** edits a local draft. Save changes commits that draft once;
  Cancel, Escape, and backdrop dismissal discard it. The separate **Save on
  this computer** credential action is intentionally immediate and
  server-managed, so it is not rolled back by cancelling unrelated settings.
  Automatic shows only its applicable OpenRouter and local-analysis controls;
  Manual-only provider, cloud-analysis, and capability choices stay in Manual
  Model mode.
- **Production** shows one plain-language current task, elapsed time,
  preserved-work evidence, the next safe outcome, and determinate progress
  only when the runtime supplies a bounded value. Logs, provider attempts,
  iterations, advisory measurements, and local design evidence remain
  available in **Technical details and activity**; none can imply approval or
  completion.
- **History** combines stored history with read-only startup reconciliation
  and reviewable-session projections. Sessions needing a decision appear
  first and open Candidate Review directly. Download is offered only for an
  available or verified output. A failed history deletion leaves the visible
  record in place and reports the failure.
- **Candidate Review** uses the server projection title, message, candidates,
  integrity state, legal actions, and finalization evidence. Listening to a
  tab is not a human choice. An AI recommendation is listening guidance only.
  Optional taste reasons and transition evidence are disclosures; every draft
  and its primary player remain visible.

An idle screen does not invent an output player or technical audio facts.
Creative/selected activity uses Copper, verified/safe evidence uses Tide, and
failure or destructive warnings use Coral with text and icons so color is
never the only status cue. At narrow desktop widths and zoom-equivalent
layouts below the `lg` breakpoint, the Library and workspace stack instead of
competing in fixed sidebars; the Session Tape scrolls horizontally without
hiding stages.

## Candidate Review and completion truth

Candidate Review is the user-facing destination whenever a rendered draft
needs a decision, an automatic correction cannot proceed, or final promotion
was interrupted. It is also restored automatically on startup. The screen:

- shows every registered draft, its local path, size, duration, technical
  status, OpenRouter review evidence, transition concerns, and deterministic
  changes from its parent;
- provides one shared range-capable audio player for A/B switching so drafts
  cannot play over each other;
- provides candidate-scoped players for every verified transition clip, with
  advisory gap, peak, tonal-change, rhythm, vocal-overlap, and timing evidence;
- keeps invalid or tampered drafts visible while disabling playback or final
  approval when integrity cannot be verified;
- labels AI approval as a recommendation only and requires an append-only human
  approval before a technically valid draft can be promoted; and
- resumes an interrupted finalization without rerendering or duplicating the
  approval.

When an interrupted Automatic session resumes, the browser reads the exact
design authority committed with the original session-creation response. It
does not resubmit that operation using current UI settings, so later
configuration changes cannot collide with the original idempotency key or
silently redesign the interrupted session.
The resumed run also claims the checkpoint with a sequence newer than the
previous browser owner. This lets a reload continue saving progress while
delayed writes from the superseded tab remain rejected as stale.
If a candidate was registered just before the browser stopped, resume
reconciles the checkpoint with the durable manifest and continues technical or
musical review from that immutable MP3. It does not render the same arrangement
again.

The UI reports **Final MP3 created successfully** only when the finalization
journal is complete, the promoted bytes match the selected registered
candidate, FFmpeg can decode the final audio, history and wisdom were projected,
and authoritative session state is `completed`. A verified final exposes
playback, download, its local path, and finalization time. Refresh or server
restart restores the same candidates and verified final. A rendered candidate
alone is never reported as completion.

Manual Model mode supports the Gemini and OpenRouter models listed in `src/components/ConfigPanel.tsx`, plus a custom OpenRouter model ID. Saved provider/model pairs are validated and visibly migrated to a compatible default when necessary.

## Capabilities and local security

- Requests require a local Host and local same-origin policy; cross-site mutations are rejected.
- Default manual capability `contained` limits file operations to the current session and shell access to bounded read-only diagnostics.
- `expert` capability intentionally permits arbitrary shell commands with the Windows account's permissions and must be enabled explicitly.
- Paths are canonicalized and symlink/junction escape is rejected for protected operations.
- Provider credentials, authorization headers, signed URLs, and secret-like values are redacted from logs, SSE, checkpoints, and tool results.
- Manual tool contracts are strict and versioned. Legacy artifacts are adapted only when they can be safely bound; otherwise the UI requires restart/discard.

## Data, recovery, and retention

Persistent source audio, library records, history, wisdom, taste-preference
events, checkpoints, candidates, manifests, and completed outputs are user
data. The application does not run automatic cleanup over these classes.

- Core JSON stores fail closed on corrupt reads and use atomic writes plus last-known-good backups.
- Source upload stages, probes, hashes, capacity-checks, and atomically
  registers media; cross-volume moves use copy-then-publish. Deletion is a
  pending/quarantine transaction rather than immediate erasure.
- Automatic checkpoints are source/design/config bound. Changed or legacy-unbound state requires an explicit user decision.
- Candidate manifests retain append-only technical, musical, human, and
  correction evidence. Resource limits enter manual review without deleting
  older candidates. Candidate playback requires a manifest registration plus
  canonical path, size, and SHA-256 integrity. Final promotion revalidates the
  same identity, verifies full-audio FFmpeg decoding, and follows a recoverable
  finalization journal.
- Automatic state is revisioned and idempotent. Cancellation is durable,
  session-wide, and leaves protected completed artifacts intact; startup
  reconciliation only classifies interrupted boundaries and never deletes data.
- SSE publishes named, sequenced, replayable events and an authoritative snapshot.
- `/api/storage/inventory` is inventory-only: all entries are `preserve`, and deletion candidates are always zero.

Current declared envelopes include 25 tracks per project, 24 hours aggregate source duration, 30 minutes per full-memory analysis, 500 session log entries, 50 uploads per request, 500 MiB per uploaded file, and a 1 GiB free-space reserve after incoming bytes.

## Browser accessibility

Core upload, configuration, history, reorder, progress, error, recovery, and
Candidate Review workflows expose semantic controls, keyboard operation, focus
management, live states, reduced-motion behavior, and minimum 44px interaction
targets. Async Production and Candidate Review entry focuses the new primary
heading only when focus would otherwise be lost; live regions announce
progress, reconnect, and errors without stealing active focus. Settings traps
focus and restores it to the opener, Candidate tabs use roving keyboard focus,
and all playback and finalization actions are native controls with visible
focus.

The local release suite checks these source-level contracts and uses mocked
local APIs for browser acceptance. Viewport verification covers 1280×720,
1366×768, 1440×900, 1920×1080, and 2560×1440 plus 125% and 150%
zoom-equivalent layouts. Historical Phase 10 verification also covered axe
WCAG A/AA, Lighthouse, refresh, two-tab isolation, and an isolated two-draft
Candidate Review fixture.

## API contract

The complete executable Express registration list is maintained in [api-routes.md](api-routes.md) and checked against `server.ts` by `scripts/release-contract.mjs`.

## Historical material

See [plans/README.md](plans/README.md) for the status of dated plans. Stabilization evidence and known residual risks are recorded under `docs/audits/`; these files must not be rewritten to hide earlier incidents.
