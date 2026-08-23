# Latest transition musical-quality investigation

## Scope and safety

- Inspect session `0edz2pa7` and candidate `candidate-003` read-only.
- Preserve every existing draft, preview, final, manifest, history item, and input track.
- Render all experiments outside the application data folders.

## Observed evidence

### Transition 1

- Geek U.S.A. at 160.9s to SAVMIRROR at 0s.
- Style: `dramatic_cut`, four seconds.
- The middle falls from roughly -17 dB/-20 dB to about -48 dB.
- Saved quality result: seam energy dip `0.9748`.

### Transition 2

- SAVMIRROR at 116.5s to the recovered track at 0s.
- Style: `dramatic_cut`, four seconds.
- The middle falls from roughly -18 dB/-17 dB to about -46 dB.
- Saved quality result: seam energy dip `0.9723`.

### Transition 3

- Recovered track at 30.8s to Edin at 90.1s.
- Style: `smooth_blend`, four seconds.
- The outgoing window is about 5.9 dB louder than the incoming window.
- Saved quality result: loudness jump `7.132 dB`.

## Confirmed causes

1. `dramatic_cut` uses exponential fade-out and exponential fade-in at the same time. Both sources are nearly silent at the center.
2. The renderer does not match the volume of the exact source windows before blending them.
3. Severe gaps, center energy collapses, and large volume jumps are warnings rather than blockers.
4. The final candidate quality check does not include transition-preview failures.
5. Smooth-transition preference does not strongly discourage harsh-cut options.
6. The whole-mix listening review failed for this session, leaving no later musical review to catch the joins.

## Isolated comparison evidence

- Transition 1 with exact-window attenuation and `dese` curves:
  - seam dip `0.0688`
  - loudness jump `1.52 dB`
  - no warnings
- Transition 2 with exact-window attenuation and `dese` curves:
  - seam dip `0.0961`
  - loudness jump `1.237 dB`
  - no warnings
- Transition 3 with exact-window attenuation and equal-power `qsin` curves:
  - seam dip `0`
  - loudness jump `1.95 dB`
  - no warnings

## Planned fix

1. Add exact-window level measurement and attenuation-only matching.
2. Replace center-collapsing fade curves with tested safe curves.
3. Store the measured gains with the resolved transition so preview and full render agree.
4. Turn clearly audible gaps, severe energy collapse, and major volume jumps into blocking failures.
5. Make smooth-transition requests prefer smooth transition types.
6. Add regression tests, render an isolated comparison candidate, and run the complete release checks.

## Verification result

An isolated full-length copy of candidate 3 was rendered under the new policy.
The original candidate remains unchanged.

| Handoff | Old result | Fixed result |
|---|---|---|
| 1 | invalid; seam dip 0.9762 | valid; seam dip 0; loudness jump 0.153 dB |
| 2 | invalid; seam dip 0.9739 | valid; seam dip 0.0936; loudness jump 1.213 dB |
| 3 | invalid; loudness jump 11.88 dB | valid; seam dip 0; loudness jump 1.941 dB |

The fixed comparison is a verified 326.23-second MP3 under the operating-system
temporary folder. It is not registered as a draft and cannot alter Candidate
Review history.

## Status

Root cause fixed. Focused tests, the full mocked suite, TypeScript checks,
isolated end-to-end workflow, production build/startup smoke test, and the
real-audio comparison all pass. Every registered candidate and transition
preview in session `0edz2pa7` still matches its original manifest SHA-256.
