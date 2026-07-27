# OpenRouter Arrangement `invalid argument` — Debug Session

> Diagnostic evidence for the July 16, 2026 Automatic v4 arrangement failure.
> Current runtime rules remain authoritative in `AGENTS.md` and
> `docs/current-operations.md`.

## Status

RESOLVED / LIVE CHROME ACCEPTANCE REACHED CANDIDATE REVIEW /
FULL TEST, E2E, AND PRODUCTION BUILD PASSED

The final verification used the configured OpenRouter route in the user's
local app. The first schema projection did not pass its human retry; the
evidence, replacement fix, and later workflow defects exposed by that fix are
recorded below. No final MP3 was promoted during acceptance.

## Symptoms

- The first `POST /api/provider/openrouter` returned HTTP 400 with nested Google
  provider detail `Request contains an invalid argument`.
- `requestStructuredArtifact()` correctly treated that as a rejected required
  tool call and made its one bounded recovery request.
- The strict `response_format: { type: "json_schema" }` recovery request also
  returned the same HTTP 400, so no arrangement was stored and no draft was
  rendered.
- The UI correctly preserved the invariant: no local fallback, no false final,
  and explicit Retry AI / Change model / Cancel actions.
- After the first provider-subset projection, the user retried real session
  `9o4rsjzr`. Both the required-tool request and strict structured-output
  recovery still failed through both Google and Google AI Studio endpoints
  with the same opaque `INVALID_ARGUMENT` response.

## Root cause

The first diagnosis was incomplete. Removing unsupported draft-2020-12 fields
was necessary, but the projected payload still expressed standard JSON Schema
item, string-length, and object-property bounds as JSON numbers. OpenRouter
translates these OpenAI-compatible schemas through Gemini's legacy OpenAPI
`Schema` / `parameters` contract. In that contract `maxItems`, `minItems`,
`maxLength`, `minLength`, `maxProperties`, and `minProperties` are protobuf
`int64` JSON strings, while `minimum` and `maximum` are numbers.

The captured requests sent Zod's numeric forms unchanged. That is a concrete
type mismatch in both the tool schema and response-format schema before the
model runs, and Google reports it only as `Request contains an invalid
argument`. The provider projection now omits those transport-unsafe hints;
local Zod validation retains every bound.

The arrangement schema also exposed optional `executionPermissions` to the
model. Those permissions belong to the versioned local correction catalog and
are not an arrangement decision. The second fix removes that property from
both provider-facing `set_design_plan` schemas, reducing constraint complexity
and restoring the intended authority boundary.

Two independent downstream defects became visible only after the provider 400
was removed:

1. The global top-32 transition truncation represented only 9 directed track
   pairs and disconnected 4 of the 8 selected tracks. Models could not build a
   locally valid complete arrangement from that graph. The selector now
   preserves every adjacent edge of a complete recommended order, and local
   code enumerates complete validated options for OpenRouter to choose without
   combining or inventing transitions.
2. Resume replayed durable idempotency responses after restart but did not
   restore the accepted project brief, immutable arrangement, or successful
   transition execution into the process-local session cache. Replayed
   authority is now rehydrated from validated inputs and the immutable
   arrangement artifact.

The live run then exposed an MP3 tail-boundary problem: a planned exit of
267.1s sat at a compressed source tail whose container/decode timings differed
slightly. A full-duration `acrossfade` received fewer than four decoded seconds
and emitted an empty file. Preview windows now reserve 125ms of decoded-audio
tail headroom, and beat snapping cannot move a window back beyond that limit.

### Superseded first hypothesis

The original full arrangement schema did contain provider-incompatible fields:

- root `$schema: "https://json-schema.org/draft/2020-12/schema"`;
- numeric `const: 1` for `schemaVersion`;
- nested `additionalProperties: false` objects; and
- multiple unsupported `exclusiveMinimum` constraints.

The primary tool path obtained that schema through
`SPECIALIST_TOOLS.arrangement[0].function.parameters`. The recovery path
independently regenerated the same full schema at
`z.toJSONSchema(ArrangementPlanSchema)`. Therefore changing only the tool
wrapper or only `response_format` could not fix both observed 400 responses.
However, the failed human retry proved that removing only those fields did not
eliminate every Google transport incompatibility.

## Evidence

1. Chrome/CDP captured both post-projection requests for session `9o4rsjzr`.
   Their schemas contained only `default`, `enum`, `items`, numeric item/string
   bounds, numeric minimum/maximum, `properties`, `required`, and `type`; both
   Google endpoint families still rejected both forms.
2. The installed `@google/genai` declaration and Google's `Schema` API
   reference type the six item/string/property bounds as `string (int64
   format)`, not JSON numbers. They type numeric `minimum`/`maximum` as numbers.
3. A local dump of `z.toJSONSchema(ArrangementPlanSchema)` confirms Zod emits
   those bounds as standard JSON Schema numbers.
4. `buildOpenRouterRequest()` previously copied `input.tools` and
   `input.structuredOutput.schema` verbatim into the request body.
5. The live, read-only OpenRouter endpoint inventory for
   `google/gemini-3.1-pro-preview` advertised `tools`, `tool_choice`,
   `response_format`, and `structured_outputs` for its Google endpoints. The
   model and top-level parameters were therefore available; the nested schema
   was the differentiating invalid argument.
6. OpenRouter documents OpenAI-shaped tool envelopes and warns that invalid
   structured-output schemas fail. Google documents only a subset of schema
   vocabulary for Gemini declarations, not arbitrary draft 2020-12 schemas:
   - https://openrouter.ai/docs/guides/features/tool-calling
   - https://openrouter.ai/docs/guides/features/structured-outputs
   - https://ai.google.dev/gemini-api/docs/function-calling
   - https://ai.google.dev/gemini-api/docs/structured-output
7. Google also documents that schemas with long array bounds and many optional
   properties can cross opaque complexity limits and return HTTP 400. Removing
   the local-only nested permissions avoids spending that constraint budget.
8. Both stack traces align with this path: `providers.ts` builds/sends the
   request, while `specialistOrchestrator.ts` first sends the required tool and
   then the structured-output recovery.

## Fix

`src/engine/providerRequest.ts` now projects schemas for `google/*` OpenRouter
models onto the fields that remain type-compatible through OpenRouter's legacy
Gemini translation, including:

- `type`
- `description`
- `enum`
- `required`
- `properties`
- `items`
- numeric `minimum` / `maximum`, format, pattern, and `anyOf` constraints

Unsupported `$schema` and `additionalProperties` fields are removed. Numeric
`const` becomes equal `minimum`/`maximum`, string `const` becomes a one-value
`enum`, exclusive integer bounds are converted exactly, and exclusive floating
bounds become conservative inclusive bounds for provider guidance. Numeric
int64 bounds are omitted rather than sent with the wrong legacy-Schema wire
type; ignored `default` hints are also omitted to minimize the translated
constraint surface. The
projection is recursive, is applied to both the required-tool payload and
the strict structured-output recovery payload, and does not mutate the source
tool or Zod schema. Non-Google OpenRouter model payloads retain their existing
schema behavior. For `set_design_plan`, the local-only `executionPermissions`
property is omitted from both provider request forms.

This is only a provider-facing hint. `ArrangementPlanSchema.safeParse()` and
`validateArrangementForWorkflow()` remain the authoritative gates, including
literal, positive/range, string-length, unknown-key, local ID/timestamp, and
transition-candidate authority checks. An invalid model response still cannot
be stored or rendered.

## Regression coverage

`src/engine/providerRequest.test.ts` now builds both real arrangement request
forms and asserts that:

- the Google provider payload contains none of `$schema`, `const`, exclusive
  numeric bounds, or `additionalProperties`;
- transport-unsafe numeric int64 bounds and defaults are absent;
- supported numeric minimum/maximum constraints remain present;
- local-only execution permissions are absent from both request forms;
- the source `SPECIALIST_TOOLS.arrangement` object is not mutated;
- strict structured output still keeps its required envelope, provider routing
  requirement, and response-healing plugin; and
- the unchanged local Zod schema still rejects an invalid arrangement.

The required-tool schema requires `transitionCandidateId`, while the structured
fallback currently regenerates the base Zod schema where that field is
optional. This is not the HTTP 400 cause and remains safe because
`bindLegacyArrangementAuthority()` and `validateArrangementForWorkflow()` bind
and validate the exact local candidate before persistence or rendering. It is
recorded here as a future contract-unification cleanup; this fix does not weaken
the local authority gate.

## Verification results

- `npm exec -- tsx src/engine/providerRequest.test.ts` — PASS
- `npm exec -- tsx src/engine/providers.test.ts` — PASS
- `npm exec -- tsx src/engine/specialistOrchestrator.checkpoint.test.ts` — PASS
- `npm exec -- tsc --noEmit` — PASS
- `npm test` — PASS, including replay hydration and transition-tail regressions
- `npm run test:e2e` — PASS, including a live free-model OpenRouter audio review
- `npm run build` — PASS; `dist/server.js` emitted

Chrome acceptance on the isolated patched instance at port 3001 proved:

- Gemini accepted the projected request instead of returning HTTP 400;
- local authority prepared 8 complete arrangement choices and Gemini selected
  one that passed strict local validation;
- a restart at the production checkpoint restored the locked arrangement;
- all 7 transition previews rendered after tail-safe timing resolution; and
- `candidate-001` rendered, was registered, and opened in Candidate Review.

The registered candidate is a decodable 48kHz stereo 320kbps MP3, duration
598.01s, size 23,921,325 bytes, with matching SHA-256
`54b1a1abe3b086c78042b9933f5a593003a729aba4ffb359b83fdbf9cdb8368e`.
It remains a draft: `finalizedCandidateId` and `finalOutputPath` are null.

The live acceptance necessarily created and registered the new immutable draft
and its transition previews in session `qgzdl280`. Existing music, older
candidates, finals, environment files, and credentials were not changed.

## Competing hypotheses eliminated

- **Unsupported model / missing tool capability:** eliminated by the current
  endpoint inventory advertising all four required top-level parameters.
- **OpenRouter proxy corruption:** the local proxy forwards the serialized body
  unchanged; both different envelopes reached the same upstream schema error.
- **Request-size rejection:** the builder's pre-network budget check passed and
  the response was provider HTTP 400, not the local/provider 413 path.
- **Credential failure:** that path is classified as 401/403; the observed
  response was an upstream Google argument-validation 400.
- **Arrangement content as the original 400 cause:** eliminated because the 400
  occurred before model execution. A separate disconnected candidate graph did
  explain later locally rejected model outputs and was fixed independently.
- **Rendering as the original 400 cause:** eliminated because rendering starts
  only after local validation. A separate compressed-tail preview defect was
  subsequently reproduced and fixed.

## Operator verification

The patched development instance is left open on port 3001 in Candidate Review.
The original elevated listener on port 3000 was not terminated or mutated; it
must be restarted by its owner before it can load the updated source/build.
After restart, use a new automatic run or explicitly resume a preserved
checkpoint and confirm it reaches Candidate Review. Human draft selection is
still mandatory before any final promotion.
