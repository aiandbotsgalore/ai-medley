#!/usr/bin/env python3
"""
Deterministic Magic Transition DSP Worker for AI Medley Architect.

Implements 5 studio-grade medley transitions / finale techniques:
  1. baton_pass      - Demucs 4-stem instrument-by-instrument relay
  2. pivot_note      - Shared-pitch frozen harmonic tempo portal
  3. ghost_room      - Progressive spectral brightness & stereo room halo morph
  4. tape_brake      - Analog reel-to-reel pitch-down slowdown -> razor beat-1 launch
  5. callback_finale - Abbey Road circular vocal/lead motif reprise into closing track

Always reads source tracks strictly read-only, writes atomically to a temp WAV
and renames to --output, outputs 48 kHz stereo PCM16 WAV with zero NaNs and
true-peak soft limiting, and prints a single JSON result line to stdout.
"""

import argparse
import gc
import json
import math
import os
import subprocess
import sys
import tempfile
import threading
import warnings

warnings.filterwarnings("ignore")

import numpy as np
import soundfile as sf
from scipy import signal

SR = 48000
NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
NOTE_BASE_HZ = [
    65.41, 69.30, 73.42, 77.78, 82.41, 87.31,
    92.50, 98.00, 103.83, 110.00, 116.54, 123.47,
]  # C2..B2


def load_slice_stereo(path: str, start_sec: float, duration_sec: float, ffmpeg_bin: str) -> np.ndarray:
    """Decode only the exact [start_sec, start_sec + duration_sec] window at 48kHz stereo."""
    safe_start = max(0.0, float(start_sec))
    safe_dur = max(0.25, float(duration_sec))
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        cmd = [
            ffmpeg_bin, "-y",
            "-ss", f"{safe_start:.4f}",
            "-t", f"{safe_dur:.4f}",
            "-i", path,
            "-ac", "2",
            "-ar", str(SR),
            "-c:a", "pcm_f32le",
            "-f", "wav",
            tmp_path,
        ]
        subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        y, _ = sf.read(tmp_path, dtype="float32", always_2d=True)
        arr = y.T.astype(np.float32)  # (2, N)
        if arr.shape[0] == 1:
            arr = np.vstack([arr, arr])
        elif arr.shape[0] > 2:
            arr = arr[:2]
        return np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def apply_db_gain(x: np.ndarray, gain_db: float) -> np.ndarray:
    if abs(gain_db) < 0.01:
        return x
    return (x * float(10.0 ** (gain_db / 20.0))).astype(np.float32)


def rms_db(x: np.ndarray) -> float:
    return 20.0 * math.log10(max(float(np.sqrt(np.mean(x ** 2) + 1e-12)), 1e-6))


def soft_limit(x: np.ndarray, ceiling: float = 0.93) -> np.ndarray:
    x = np.nan_to_num(x, nan=0.0, posinf=0.0, neginf=0.0)
    peak = float(np.max(np.abs(x)) + 1e-12)
    if peak <= ceiling:
        return x.astype(np.float32)
    return (np.tanh((x / max(peak, 1.0)) * 1.12) / math.tanh(1.12) * ceiling).astype(np.float32)


def smooth_ramp(n: int, v0: float, v1: float) -> np.ndarray:
    if n <= 0:
        return np.zeros((1, 0), dtype=np.float32)
    c = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, n, dtype=np.float64)))
    return (v0 + (v1 - v0) * c).astype(np.float32)[None, :]


def envelope_curve(total_len: int, start_frac: float, end_frac: float, fade_in: bool) -> np.ndarray:
    env = np.zeros(total_len, dtype=np.float32) if fade_in else np.ones(total_len, dtype=np.float32)
    i0 = max(0, min(total_len, int(start_frac * total_len)))
    i1 = max(i0 + 1, min(total_len, int(end_frac * total_len)))
    ramp = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, i1 - i0, dtype=np.float64)))
    if fade_in:
        env[i0:i1] = ramp.astype(np.float32)
        env[i1:] = 1.0
    else:
        env[i0:i1] = (1.0 - ramp).astype(np.float32)
        env[i1:] = 0.0
    return env[None, :]


def make_stereo_reverb(x: np.ndarray, rt60: float = 2.4, wet_lowpass: float = 4800.0, seed: int = 42) -> np.ndarray:
    ir_len = max(1024, int(rt60 * SR))
    rng = np.random.default_rng(seed)
    t = np.arange(ir_len, dtype=np.float64) / SR
    decay = np.exp(-6.91 * t / max(0.3, rt60)).astype(np.float32)
    predelay = int(0.018 * SR)
    ir_l = rng.standard_normal(ir_len).astype(np.float32) * decay
    ir_r = rng.standard_normal(ir_len).astype(np.float32) * decay
    ir_l[:predelay] = 0.0
    ir_r[:predelay] = 0.0
    ramp = min(int(0.04 * SR), max(1, ir_len - predelay))
    ir_l[predelay : predelay + ramp] *= np.linspace(0.0, 1.0, ramp, dtype=np.float32)
    ir_r[predelay : predelay + ramp] *= np.linspace(0.0, 1.0, ramp, dtype=np.float32)
    sos = signal.butter(2, min(wet_lowpass, SR * 0.45), btype="low", fs=SR, output="sos")
    ir_l = signal.sosfilt(sos, ir_l)
    ir_r = signal.sosfilt(sos, ir_r)
    ir_l /= float(np.sqrt(np.sum(ir_l ** 2) + 1e-9))
    ir_r /= float(np.sqrt(np.sum(ir_r ** 2) + 1e-9))
    wet_l = signal.fftconvolve(x[0], ir_l, mode="full")
    wet_r = signal.fftconvolve(x[1], ir_r, mode="full")
    return np.vstack([wet_l, wet_r]).astype(np.float32)


def spectral_centroid_hz(x: np.ndarray) -> float:
    mono = np.mean(x, axis=0)
    if len(mono) < 2048:
        return 1800.0
    spec = np.abs(np.fft.rfft(mono * np.hanning(len(mono))))
    freqs = np.fft.rfftfreq(len(mono), 1.0 / SR)
    denom = float(np.sum(spec) + 1e-9)
    return float(np.sum(freqs * spec) / denom)


def detect_shared_pitch(a: np.ndarray, b: np.ndarray) -> tuple[str, float]:
    """Find strongest shared pitch class between Track A exit and Track B entry."""
    try:
        import librosa
        mono_a = np.mean(a[:, -min(a.shape[1], int(3.0 * SR)) :], axis=0)
        mono_b = np.mean(b[:, : min(b.shape[1], int(3.0 * SR))], axis=0)
        ca = np.mean(librosa.feature.chroma_stft(y=mono_a, sr=SR), axis=1)
        cb = np.mean(librosa.feature.chroma_stft(y=mono_b, sr=SR), axis=1)
        ca /= float(np.max(ca) + 1e-8)
        cb /= float(np.max(cb) + 1e-8)
        shared = ca * cb
        idx = int(np.argmax(shared))
        return NOTES[idx], NOTE_BASE_HZ[idx]
    except Exception:
        return "G", 98.0


_DEMUCS_MODEL_CACHE: dict[tuple[str, str], object] = {}
_DEMUCS_LOCK = threading.Lock()


def _get_cached_demucs_model(model_name: str, device: str):
    from demucs.pretrained import get_model

    key = (model_name, device)
    model = _DEMUCS_MODEL_CACHE.get(key)
    if model is None:
        model = get_model(model_name)
        if device == "cuda":
            model.cuda()
        else:
            model.cpu()
        model.eval()
        _DEMUCS_MODEL_CACHE[key] = model
    return model


def separate_stems_demucs(x_stereo: np.ndarray, model_name: str = "htdemucs") -> dict[str, np.ndarray]:
    """Lazy-load Demucs htdemucs ONLY when baton_pass or callback_finale runs."""
    import torch
    from demucs.apply import apply_model

    device = "cuda" if torch.cuda.is_available() else "cpu"
    orig_n = x_stereo.shape[1]

    with _DEMUCS_LOCK:
        model = _get_cached_demucs_model(model_name, device)
        # Demucs native rate is 44100; resample cleanly if needed
        demucs_sr = getattr(model, "samplerate", 44100)
        if demucs_sr != SR:
            import librosa
            x_in = np.vstack([
                librosa.resample(x_stereo[0], orig_sr=SR, target_sr=demucs_sr),
                librosa.resample(x_stereo[1], orig_sr=SR, target_sr=demucs_sr),
            ]).astype(np.float32)
        else:
            x_in = x_stereo

        wav = torch.from_numpy(x_in).unsqueeze(0)
        ref = wav.mean(0)
        wav = (wav - ref.mean()) / (ref.std() + 1e-8)
        sources = None

        if device == "cuda":
            try:
                with torch.no_grad():
                    sources = apply_model(
                        model, wav, device="cuda", shifts=1, split=True, overlap=0.25, progress=False
                    )[0].cpu()
                sources = sources * (ref.std() + 1e-8) + ref.mean()
            except torch.cuda.OutOfMemoryError:
                del wav, ref, sources, model
                _DEMUCS_MODEL_CACHE.pop((model_name, "cuda"), None)
                gc.collect()
                torch.cuda.empty_cache()
                model = _get_cached_demucs_model(model_name, "cpu")
                wav = torch.from_numpy(x_in).unsqueeze(0)
                ref = wav.mean(0)
                wav = (wav - ref.mean()) / (ref.std() + 1e-8)
                with torch.no_grad():
                    sources = apply_model(
                        model, wav, device="cpu", shifts=1, split=True, overlap=0.25, progress=False
                    )[0].cpu()
                sources = sources * (ref.std() + 1e-8) + ref.mean()
        else:
            with torch.no_grad():
                sources = apply_model(
                    model, wav, device="cpu", shifts=1, split=True, overlap=0.25, progress=False
                )[0].cpu()
            sources = sources * (ref.std() + 1e-8) + ref.mean()

        model_sources = list(model.sources)

    out = {}
    for idx, name in enumerate(model_sources):
        stem = sources[idx].cpu().numpy().astype(np.float32)
        if demucs_sr != SR:
            import librosa
            stem = np.vstack([
                librosa.resample(stem[0], orig_sr=demucs_sr, target_sr=SR),
                librosa.resample(stem[1], orig_sr=demucs_sr, target_sr=SR),
            ]).astype(np.float32)
        # Match exact sample count orig_n
        if stem.shape[1] > orig_n:
            stem = stem[:, :orig_n]
        elif stem.shape[1] < orig_n:
            stem = np.pad(stem, ((0, 0), (0, orig_n - stem.shape[1])))
        out[name] = stem
    return out


def render_baton_pass(args) -> dict:
    """Demucs 4-stem instrument-by-instrument relay across [fromExit - dur .. fromExit] x [toEntry .. toEntry + dur]."""
    dur = max(3.0, min(14.0, float(args.duration)))
    pre_start = max(0.0, float(args.from_exit) - dur)
    actual_dur = float(args.from_exit) - pre_start
    a_raw = apply_db_gain(load_slice_stereo(args.from_path, pre_start, actual_dur, args.ffmpeg), args.from_gain_db)
    b_raw = apply_db_gain(load_slice_stereo(args.to_path, float(args.to_entry), actual_dur, args.ffmpeg), args.to_gain_db)

    n = min(a_raw.shape[1], b_raw.shape[1])
    if n < int(1.0 * SR):
        raise ValueError("Baton Pass requires at least 1s of available audio on both sides")
    a_raw = a_raw[:, :n]
    b_raw = b_raw[:, :n]

    a_stems = separate_stems_demucs(a_raw)
    b_stems = separate_stems_demucs(b_raw)

    # 4-stage relay: vocals out -> drums swap -> bass swap -> guitars/other swap -> vocals in
    mix = np.zeros((2, n), dtype=np.float32)
    mix += a_stems["vocals"] * envelope_curve(n, 0.00, 0.24, fade_in=False)
    mix += a_stems["drums"]  * envelope_curve(n, 0.12, 0.38, fade_in=False)
    mix += b_stems["drums"]  * envelope_curve(n, 0.10, 0.36, fade_in=True)
    mix += a_stems["bass"]   * envelope_curve(n, 0.36, 0.60, fade_in=False)
    mix += b_stems["bass"]   * envelope_curve(n, 0.34, 0.58, fade_in=True)
    mix += a_stems["other"]  * envelope_curve(n, 0.56, 0.88, fade_in=False)
    mix += b_stems["other"]  * envelope_curve(n, 0.52, 0.82, fade_in=True)
    mix += b_stems["vocals"] * envelope_curve(n, 0.76, 0.96, fade_in=True)

    return {
        "audio": soft_limit(mix),
        "preConsumeSec": round(n / SR, 4),
        "postConsumeSec": round(n / SR, 4),
        "detail": f"Demucs 4-stem Baton Pass relay ({n/SR:.2f}s: vocals out → drums → bass → guitars → vocals in)",
    }


def render_pivot_note(args) -> dict:
    """Shared-pitch frozen harmonic swell bridging mismatched tempos/keys."""
    dur = max(2.0, min(10.0, float(args.duration)))
    pre_sec = min(2.4, max(1.4, dur * 0.4))
    post_sec = min(2.0, max(1.0, dur * 0.35))
    hold_sec = min(2.4, max(1.6, dur * 0.45))

    pre_start = max(0.0, float(args.from_exit) - pre_sec)
    actual_pre = float(args.from_exit) - pre_start
    a_seg = apply_db_gain(load_slice_stereo(args.from_path, pre_start, actual_pre, args.ffmpeg), args.from_gain_db)
    b_seg = apply_db_gain(load_slice_stereo(args.to_path, float(args.to_entry), post_sec, args.ffmpeg), args.to_gain_db)

    note_name, base_hz = detect_shared_pitch(a_seg, b_seg)
    # Multi-octave resonant harmonic bank anchored to detected shared pitch
    freqs = [
        (base_hz, 0.55),
        (base_hz * 2.0, 1.0),
        (base_hz * 3.0, 0.55),
        (base_hz * 4.0, 0.85),
        (base_hz * 8.0, 0.35),
    ]
    resonated = np.zeros_like(a_seg)
    for f0, w in freqs:
        if 45.0 <= f0 < SR * 0.42:
            b_bp, a_bp = signal.iirpeak(f0, Q=16.0, fs=SR)
            resonated += signal.filtfilt(b_bp, a_bp, a_seg, axis=1).astype(np.float32) * w

    # Granular freeze + cathedral stereo reverb wash for organic seamless sustain
    a_fo = min(int(1.0 * SR), a_seg.shape[1] // 2)
    b_fi = min(int(0.22 * SR), b_seg.shape[1] // 3)
    portal_len = a_fo + int(hold_sec * SR) + int(0.65 * SR)
    grain_len = min(int(0.8 * SR), resonated.shape[1])
    grain = resonated[:, max(0, resonated.shape[1] - grain_len) : resonated.shape[1]]
    win_hann = np.hanning(grain.shape[1]).astype(np.float32)[None, :]
    portal = np.zeros((2, portal_len), dtype=np.float32)
    step = max(256, grain.shape[1] // 4)
    pos = 0
    while pos + grain.shape[1] <= portal_len:
        portal[:, pos : pos + grain.shape[1]] += grain * win_hann
        pos += step
    portal = make_stereo_reverb(portal, rt60=2.6, wet_lowpass=3600.0, seed=42)[:, :portal_len]
    # Level-match portal gently right under Track A's RMS
    target_portal_db = max(-24.0, min(-13.5, rms_db(a_seg) - 1.5))
    portal = apply_db_gain(portal, target_portal_db - rms_db(portal))

    p_env = np.ones(portal_len, dtype=np.float32)
    p_in = min(int(0.85 * SR), portal_len // 3)
    p_out = min(int(0.65 * SR), portal_len // 3)
    p_env[:p_in] = (np.linspace(0.0, 0.85, p_in, dtype=np.float32) ** 1.3)
    if portal_len - p_in - p_out > 0:
        p_env[p_in : portal_len - p_out] = np.linspace(0.85, 1.12, portal_len - p_in - p_out, dtype=np.float32)
    p_env[-p_out:] = np.linspace(1.12, 0.0, p_out, dtype=np.float32)
    portal *= p_env[None, :]

    a_body = a_seg.copy()
    a_body[:, -a_fo:] *= (
        np.maximum(0.0, np.cos(np.linspace(0.0, math.pi / 2.0, a_fo, dtype=np.float64))) ** 1.2
    ).astype(np.float32)[None, :]

    b_body = b_seg.copy()
    b_body[:, :b_fi] *= np.linspace(0.0, 1.0, b_fi, dtype=np.float32)[None, :]

    total_n = a_body.shape[1] + int(hold_sec * SR) + b_body.shape[1]
    out = np.zeros((2, total_n), dtype=np.float32)
    out[:, : a_body.shape[1]] += a_body
    p_start = a_body.shape[1] - a_fo
    p_use = min(portal_len, total_n - p_start)
    out[:, p_start : p_start + p_use] += portal[:, :p_use]
    b_start = a_body.shape[1] + int(hold_sec * SR)
    out[:, b_start : b_start + b_body.shape[1]] += b_body

    return {
        "audio": soft_limit(out),
        "preConsumeSec": round(a_seg.shape[1] / SR, 4),
        "postConsumeSec": round(b_seg.shape[1] / SR, 4),
        "detail": f"Pivot Note portal on shared pitch {note_name} ({base_hz*2:.0f} Hz, {hold_sec:.1f}s suspended swell)",
    }


def render_ghost_room(args) -> dict:
    """Progressive spectral brightness convergence + shared stereo room halo across the seam."""
    dur = max(2.5, min(10.0, float(args.duration)))
    pre_sec = min(4.5, max(dur, 3.0))
    post_sec = min(4.5, max(dur, 3.0))

    pre_start = max(0.0, float(args.from_exit) - pre_sec)
    actual_pre = float(args.from_exit) - pre_start
    a_seg = apply_db_gain(load_slice_stereo(args.from_path, pre_start, actual_pre, args.ffmpeg), args.from_gain_db)
    b_seg = apply_db_gain(load_slice_stereo(args.to_path, float(args.to_entry), post_sec, args.ffmpeg), args.to_gain_db)

    cent_a = spectral_centroid_hz(a_seg)
    cent_b = spectral_centroid_hz(b_seg)

    # Morph Track A's spectral color progressively toward Track B's studio tone
    a_morphed = a_seg.copy()
    b_morphed = b_seg.copy()
    morph_n = a_morphed.shape[1]
    if cent_b > cent_a + 180.0:
        # Song B is brighter -> lift Song A's upper air progressively, warm Song B's entry slightly
        sos_hi = signal.butter(2, 2200.0, btype="high", fs=SR, output="sos")
        air = signal.sosfilt(sos_hi, a_morphed, axis=1).astype(np.float32)
        strength = min(0.75, (cent_b - cent_a) / 1500.0)
        ramp = (np.linspace(0.0, strength, morph_n, dtype=np.float32) ** 1.35)[None, :]
        a_morphed = a_morphed + air * ramp

        open_n = min(int(2.4 * SR), b_morphed.shape[1])
        sos_lo = signal.butter(2, 2600.0, btype="low", fs=SR, output="sos")
        b_warm = signal.sosfilt(sos_lo, b_morphed[:, :open_n], axis=1).astype(np.float32)
        o_ramp = np.linspace(0.0, 1.0, open_n, dtype=np.float32)[None, :]
        b_morphed[:, :open_n] = b_warm * (1.0 - o_ramp) + b_morphed[:, :open_n] * o_ramp
    elif cent_a > cent_b + 180.0:
        # Song B is warmer/darker -> gently warm Song A's exit so it steps into Song B's darker room
        sos_lo = signal.butter(2, 2600.0, btype="low", fs=SR, output="sos")
        a_warm = signal.sosfilt(sos_lo, a_morphed, axis=1).astype(np.float32)
        strength = min(0.7, (cent_a - cent_b) / 1500.0)
        ramp = (np.linspace(0.0, strength, morph_n, dtype=np.float32) ** 1.3)[None, :]
        a_morphed = a_morphed * (1.0 - ramp) + a_warm * ramp

    # Shared stereo acoustic halo blooming out of Track A's final chord and carrying into Track B
    halo_src_len = min(int(2.8 * SR), a_morphed.shape[1])
    halo_src = a_morphed[:, -halo_src_len:].copy()
    halo_src *= np.linspace(0.0, 1.0, halo_src_len, dtype=np.float32)[None, :]
    halo = make_stereo_reverb(halo_src, rt60=2.3, wet_lowpass=5200.0, seed=51)

    ov = min(int(dur * SR), a_morphed.shape[1] - 128, b_morphed.shape[1] - 128)
    ov = max(int(0.8 * SR), ov)
    t_curve = np.linspace(0.0, math.pi / 2.0, ov, dtype=np.float64)
    a_fade = a_morphed.copy()
    a_fade[:, -ov:] *= np.cos(t_curve).astype(np.float32)[None, :]
    b_fade = b_morphed.copy()
    b_fade[:, :ov] *= np.sin(t_curve).astype(np.float32)[None, :]

    total_n = a_fade.shape[1] + b_fade.shape[1] - ov
    out = np.zeros((2, total_n), dtype=np.float32)
    out[:, : a_fade.shape[1]] += a_fade
    b_pos = a_fade.shape[1] - ov
    out[:, b_pos : b_pos + b_fade.shape[1]] += b_fade

    halo_pos = max(0, a_fade.shape[1] - halo_src_len)
    halo_use = min(halo.shape[1], total_n - halo_pos)
    h_env = np.ones(halo_use, dtype=np.float32)
    h_fo = min(int(1.4 * SR), halo_use // 2)
    if h_fo > 0:
        h_env[-h_fo:] = np.linspace(1.0, 0.0, h_fo, dtype=np.float32)
    out[:, halo_pos : halo_pos + halo_use] += halo[:, :halo_use] * h_env[None, :] * 0.45

    return {
        "audio": soft_limit(out),
        "preConsumeSec": round(a_seg.shape[1] / SR, 4),
        "postConsumeSec": round(b_seg.shape[1] / SR, 4),
        "detail": f"Ghost Room acoustic morph ({cent_a:.0f} Hz → {cent_b:.0f} Hz + stereo room halo)",
    }


def render_tape_brake(args) -> dict:
    """Analog reel-to-reel tape motor slowdown -> crisp micro-breath -> razor beat-1 launch."""
    dur = max(1.0, min(6.0, float(args.duration)))
    brake_sec = min(1.5, max(0.85, dur * 0.35))
    # Braking consumes ~0.65 * brake_sec of source tape because speed decelerates 1.0 -> 0.14
    source_pull_sec = max(1.5, brake_sec * 1.15)
    post_sec = 0.65

    pre_start = max(0.0, float(args.from_exit) - source_pull_sec)
    actual_pre = float(args.from_exit) - pre_start
    a_src = apply_db_gain(load_slice_stereo(args.from_path, pre_start, actual_pre, args.ffmpeg), args.from_gain_db)
    b_src = apply_db_gain(load_slice_stereo(args.to_path, float(args.to_entry), post_sec, args.ffmpeg), args.to_gain_db)

    brake_n = int(brake_sec * SR)
    t_norm = np.linspace(0.0, 1.0, brake_n, dtype=np.float64)
    speed = np.maximum(0.12, 1.0 - (t_norm ** 1.45))
    read_pos = np.cumsum(speed)
    # Anchor read_pos cleanly inside a_src
    max_pos = max(1.0, float(a_src.shape[1] - 2))
    if read_pos[-1] > max_pos:
        read_pos *= max_pos / read_pos[-1]
    idx0 = np.floor(read_pos).astype(np.int64)
    frac = (read_pos - idx0).astype(np.float32)
    brake_audio = (
        a_src[:, idx0] * (1.0 - frac)[None, :] + a_src[:, idx0 + 1] * frac[None, :]
    ).astype(np.float32)

    # Progressive analog tape warmth as the motor slows
    sos_dark = signal.butter(2, 1100.0, btype="low", fs=SR, output="sos")
    brake_dark = signal.sosfilt(sos_dark, brake_audio, axis=1).astype(np.float32)
    dark_mix = (t_norm ** 1.1).astype(np.float32)[None, :]
    brake_audio = brake_audio * (1.0 - dark_mix * 0.78) + brake_dark * (dark_mix * 0.78)
    bf = min(int(0.18 * SR), brake_n // 3)
    brake_audio[:, -bf:] *= np.linspace(1.0, 0.0, bf, dtype=np.float32)[None, :]

    breath = np.zeros((2, int(0.085 * SR)), dtype=np.float32)
    b_snap = b_src.copy()
    fi = min(int(0.005 * SR), b_snap.shape[1] // 4)
    b_snap[:, :fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)[None, :]

    out = np.concatenate([brake_audio, breath, b_snap], axis=1)
    return {
        "audio": soft_limit(out),
        "preConsumeSec": round(a_src.shape[1] / SR, 4),
        "postConsumeSec": round(b_src.shape[1] / SR, 4),
        "detail": f"Tape Brake Warp ({brake_sec:.2f}s analog slowdown + 85ms breath → razor beat-1 launch)",
    }


def render_callback_finale(args) -> dict:
    """
    Abbey Road Circular Reprise:
    Isolates an iconic 8-second vocal/lead motif from the opening song via Demucs
    and weaves it (with tempo-synced echo & cathedral reverb) into the closing
    segment while smoothly ducking the closing track's own vocals.
    """
    hook_dur = max(6.0, min(11.0, float(args.hook_duration)))
    fin_dur = max(14.0, min(28.0, float(args.finale_duration)))

    hook_raw = load_slice_stereo(args.hook_path, float(args.hook_start), hook_dur, args.ffmpeg)
    fin_raw = load_slice_stereo(args.finale_path, float(args.finale_start), fin_dur, args.ffmpeg)
    if fin_raw.shape[1] < int(10.0 * SR) or hook_raw.shape[1] < int(4.0 * SR):
        raise ValueError("Callback Finale needs at least 10s closing segment and 4s hook window")

    # Match hook loudness to closing segment
    hook_raw = apply_db_gain(hook_raw, rms_db(fin_raw) - rms_db(hook_raw))

    hook_stems = separate_stems_demucs(hook_raw)
    fin_stems = separate_stems_demucs(fin_raw)

    # Extract isolated opening vocal + subtle melodic halo (no competing drums/bass)
    cb_dry = hook_stems["vocals"] * 1.15 + hook_stems["other"] * 0.22
    sos_hp = signal.butter(2, 240.0, btype="high", fs=SR, output="sos")
    cb_dry = signal.sosfilt(sos_hp, cb_dry, axis=1).astype(np.float32)

    beat_sec = 60.0 / max(65.0, min(180.0, float(args.finale_bpm or 120.0)))
    cb_wet = make_stereo_reverb(cb_dry, rt60=2.6, wet_lowpass=5000.0, seed=91)
    cb_len = cb_dry.shape[1] + int(2.4 * SR)
    cb_full = np.zeros((2, cb_len), dtype=np.float32)
    cb_full[:, : cb_dry.shape[1]] += cb_dry * 0.88
    cb_full[:, : min(cb_len, cb_wet.shape[1])] += cb_wet[:, : min(cb_len, cb_wet.shape[1])] * 0.54

    delay_s = int(beat_sec * SR)
    if 0 < delay_s < cb_len:
        end_d = min(cb_len, delay_s + cb_dry.shape[1])
        cb_full[0, delay_s:end_d] += cb_dry[1, : end_d - delay_s] * 0.20
        cb_full[1, delay_s:end_d] += cb_dry[0, : end_d - delay_s] * 0.16

    cb_fi = min(int(0.6 * SR), cb_len // 4)
    cb_fo = min(int(1.8 * SR), cb_len // 3)
    cb_full[:, :cb_fi] *= np.linspace(0.0, 1.0, cb_fi, dtype=np.float32)[None, :]
    cb_full[:, -cb_fo:] *= np.linspace(1.0, 0.0, cb_fo, dtype=np.float32)[None, :]

    # Place the callback ~25% into the closing segment so it crests right before the outro fade
    n_fin = fin_raw.shape[1]
    cb_start = int(0.24 * n_fin)
    cb_end = min(n_fin, cb_start + cb_full.shape[1])
    cb_use = cb_end - cb_start

    voc_duck = np.ones((1, n_fin), dtype=np.float32)
    d_in = min(int(0.8 * SR), cb_use // 3)
    d_out = min(int(1.2 * SR), cb_use // 3)
    voc_duck[:, cb_start : cb_start + d_in] = np.linspace(1.0, 0.14, d_in, dtype=np.float32)
    if cb_end - d_out > cb_start + d_in:
        voc_duck[:, cb_start + d_in : cb_end - d_out] = 0.14
    voc_duck[:, cb_end - d_out : cb_end] = np.linspace(0.14, 1.0, d_out, dtype=np.float32)

    out = (
        fin_stems["drums"]
        + fin_stems["bass"]
        + fin_stems["other"]
        + fin_stems["vocals"] * voc_duck
    )
    out[:, cb_start:cb_end] += cb_full[:, :cb_use] * 0.90

    return {
        "audio": soft_limit(out),
        "preConsumeSec": 0.0,
        "postConsumeSec": round(n_fin / SR, 4),
        "detail": f"Callback Finale reprise (opening motif woven into final {n_fin/SR:.1f}s with Demucs vocal ducking)",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True, choices=["baton_pass", "pivot_note", "ghost_room", "tape_brake", "callback_finale"])
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--output", required=True)
    # Seam args
    parser.add_argument("--from-path", default="")
    parser.add_argument("--to-path", default="")
    parser.add_argument("--from-exit", type=float, default=0.0)
    parser.add_argument("--to-entry", type=float, default=0.0)
    parser.add_argument("--duration", type=float, default=5.0)
    parser.add_argument("--from-gain-db", type=float, default=0.0)
    parser.add_argument("--to-gain-db", type=float, default=0.0)
    # Callback finale args
    parser.add_argument("--hook-path", default="")
    parser.add_argument("--hook-start", type=float, default=25.0)
    parser.add_argument("--hook-duration", type=float, default=8.5)
    parser.add_argument("--finale-path", default="")
    parser.add_argument("--finale-start", type=float, default=0.0)
    parser.add_argument("--finale-duration", type=float, default=22.0)
    parser.add_argument("--finale-bpm", type=float, default=120.0)

    args = parser.parse_args()

    dispatch = {
        "baton_pass": render_baton_pass,
        "pivot_note": render_pivot_note,
        "ghost_room": render_ghost_room,
        "tape_brake": render_tape_brake,
        "callback_finale": render_callback_finale,
    }
    res = dispatch[args.mode](args)
    audio = res["audio"]

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    tmp_out = f"{args.output}.tmp.{os.getpid()}.wav"
    try:
        sf.write(tmp_out, audio.T, SR, subtype="PCM_16")
        os.replace(tmp_out, args.output)
    finally:
        if os.path.exists(tmp_out):
            try:
                os.remove(tmp_out)
            except OSError:
                pass

    payload = {
        "ok": True,
        "mode": args.mode,
        "outputPath": os.path.abspath(args.output),
        "durationSec": round(audio.shape[1] / SR, 4),
        "preConsumeSec": res["preConsumeSec"],
        "postConsumeSec": res["postConsumeSec"],
        "detail": res["detail"],
    }
    print(json.dumps(payload))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        sys.exit(1)
