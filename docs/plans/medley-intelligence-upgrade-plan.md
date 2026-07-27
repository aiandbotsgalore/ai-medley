# Medley Intelligence Upgrade Plan

Status: complete — all intelligence stages and release gates verified

## Goal

Improve section choice, transition placement, whole-medley musical shape, and
draft variety while preserving deterministic local authority, immutable
candidates, mandatory human selection, and verified final promotion.

## Architecture

The implementation remains local-first:

1. Local analyzers measure time-varying musical facts.
2. Local TypeScript derives bounded section and transition candidates.
3. OpenRouter may choose only from those registered candidates.
4. Local code validates, renders, verifies, and preserves every candidate.
5. Human approval remains mandatory before final promotion.

## Stages

### Phase 0 — Contract baseline

- Trace analysis persistence, schema validation, design compilation, and tests.
- Record compatibility requirements for previously analyzed tracks/sessions.
- Establish synthetic fixtures and baseline scoring behavior.

### Phase 1 — Phrase and vocal awareness

- Measure bar/phrase boundary confidence from the local beat/downbeat grid.
- Measure vocal-presence probability over time using a local, deterministic
  feature path with an explicit unknown state when confidence is insufficient.
- Penalize vocal-on-vocal overlaps and non-phrase-aligned exits/entries.
- Preserve safe fallback behavior for legacy analyses without these facts.

### Phase 2 — Harmonic and structural awareness

- [x] Add bounded time-varying key/chord/stability regions with explicit
  confidence and unknown behavior.
- [x] Improve local labels for intro, verse-like, chorus-like, breakdown,
  build, drop, outro, and unknown regions.
- [x] Prefer the selected exit/entry sections' local harmony, with a safe
  whole-track fallback for legacy analyses.
- [x] Preserve role diversity and 4/8/16-bar hierarchy under candidate limits.

### Phase 3 — Transition audition

- [x] Render and serve registered short previews only.
- [x] Score seam energy, clipping, gaps, loudness change, rhythm continuity,
  spectral shock, vocal-collision evidence, and planned-versus-actual timing.
- [x] Preserve preview identity, hash, duration, policy version, and evidence
  across restart; reject altered or unregistered clips.
- [x] Feed only registered preview facts into bounded selection/correction and
  expose every verified clip in Candidate Review.

### Phase 4 — Global planning and diversity

- [x] Optimize the complete sequence instead of choosing the next edge greedily.
- [x] Score opening, arc, pacing, finale, total duration, compatibility, and
  risk.
- [x] Enforce measurable distance from every previous plan so drafts are real
  options.

### Phase 5 — Taste learning

- [x] Record explicit human selections/rejections as bounded local preference
  facts.
- [x] Never infer approval from playback or AI recommendation.
- [x] Version the preference model, make its influence explainable, and reset it
  with an append-only boundary rather than deleting evidence.

### Phase 6 — Verification

- [x] Run focused tests after every phase.
- [x] Run the complete mocked suite, lint, build, production-start, and
  synthetic FFmpeg checks.
- [x] Verify candidate visibility, immutable history, final integrity,
  preference persistence, and restart.
- [x] Verify the production UI and console in an isolated browser session.
- [x] Exercise catalog-listed free OpenRouter text/tool and strict-structured
  routes. The provider's live audio route remains externally unavailable until
  the account meets OpenRouter's stated $0.50 minimum audio balance; this exact
  402 is reported without masking any other provider failure.

## Non-goals

- No source-audio mutation.
- No silent local fallback after OpenRouter arrangement failure.
- No model-authored timestamps, commands, or unregistered sections.
- No automatic final promotion.
