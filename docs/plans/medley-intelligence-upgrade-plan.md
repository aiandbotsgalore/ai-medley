# Medley Intelligence Upgrade Plan

Status: active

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

- Add time-varying tonal stability/key regions.
- Improve local labels for intro, verse-like, chorus-like, breakdown, build,
  drop, and outro regions.
- Prefer harmonically stable overlap windows and musically intentional roles.

### Phase 3 — Transition audition

- Render registered short previews only.
- Score seam energy, clipping, rhythm continuity, spectral shock, and vocal
  collision from the rendered preview.
- Feed only registered preview facts into bounded selection/correction.

### Phase 4 — Global planning and diversity

- Optimize the complete sequence instead of choosing the next edge greedily.
- Score opening, arc, pacing, finale, total duration, compatibility, and risk.
- Enforce measurable distance from previous plans so drafts are real options.

### Phase 5 — Taste learning

- Record explicit human selections/rejections as bounded local preference facts.
- Never infer approval from playback or AI recommendation.
- Version the preference model and make its influence explainable.

### Phase 6 — Verification

- Run focused tests after every phase.
- Run the complete mocked suite, lint, build, and synthetic FFmpeg checks.
- Verify candidate visibility, immutable history, final integrity, and restart.

## Non-goals

- No source-audio mutation.
- No silent local fallback after OpenRouter arrangement failure.
- No model-authored timestamps, commands, or unregistered sections.
- No automatic final promotion.

