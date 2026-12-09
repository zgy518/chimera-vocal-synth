/**
 * The Learn mode's formant estimator (src/audio/pronunciation.ts). A synthetic vowel is a glottal
 * pulse train through cascaded two-pole resonators at known formants; `analyze` must recover F1/F2
 * in the right neighbourhood. This catches the LPC sign and peak-order regressions that made the
 * estimate land between formants (or report F2 as F1).
 */
import { describe, expect, test } from "bun:test";
import { analyze, analyzeConsonant, diagnoseConsonant, scoreVowel, scoreWordVowel } from "../src/audio/pronunciation.ts";

const SR = 16000;

function synthVowelAt(sr: number, f0: number, formants: [number, number][]): Float32Array {
  const dur = 0.6;
  const n = Math.floor(sr * dur);
  const src = new Float32Array(n);
  const period = Math.round(sr / f0);
  for (let i = 200; i < n; i += period) src[i] = 1; // glottal pulse train, after a short lead-in
  let sig = src;
  for (const [F, bw] of formants) {
    const r = Math.exp((-Math.PI * bw) / sr);
    const c = 2 * r * Math.cos((2 * Math.PI * F) / sr);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = sig[i] + c * (i > 0 ? y[i - 1] : 0) - r * r * (i > 1 ? y[i - 2] : 0);
    sig = y;
  }
  let m = 0;
  for (const v of sig) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < n; i++) sig[i] /= m;
  return sig;
}

const synthVowel = (f0: number, formants: [number, number][]) => synthVowelAt(SR, f0, formants);

function measure(f0: number, F: [number, number, number]) {
  const samples = synthVowel(f0, [
    [F[0], 80],
    [F[1], 100],
    [F[2], 150],
  ]);
  const buffer = { sampleRate: SR, length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
  return analyze(buffer);
}

describe("formant estimation", () => {
  test("recovers pitch", () => {
    const m = measure(120, [700, 1300, 2500]);
    expect(Math.abs(m.f0 - 120)).toBeLessThan(6);
    expect(m.voiced).toBe(true);
  });

  test("48 kHz keeps F1 of a close vowel (the LPC order scales with bandwidth)", () => {
    const sr = 48000;
    const samples = synthVowelAt(sr, 120, [
      [342, 80],
      [2322, 100],
      [3000, 150],
    ]);
    const buffer = { sampleRate: sr, length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
    const m = analyze(buffer);
    expect(m.formants[0]).toBeGreaterThan(220);
    expect(Math.abs(m.formants[0] - 342)).toBeLessThan(120);
    expect(Math.abs(m.formants[1] - 2322)).toBeLessThan(180);
    expect(scoreVowel([342, 2322], m.formants)).toBeGreaterThanOrEqual(70);
  });

  test("recovers mid formants closely (a, ɛ)", () => {
    for (const F of [
      [700, 1300, 2500],
      [600, 1900, 2600],
    ] as [number, number, number][]) {
      const m = measure(120, F);
      expect(Math.abs(m.formants[0] - F[0])).toBeLessThan(90);
      expect(Math.abs(m.formants[1] - F[1])).toBeLessThan(120);
      expect(scoreVowel([F[0], F[1]], m.formants)).toBeGreaterThanOrEqual(90);
    }
  });

  test("finds both formants for close/low vowels (i, u), F1 near f0 included", () => {
    for (const F of [
      [320, 2400, 3000],
      [320, 900, 2400],
    ] as [number, number, number][]) {
      const m = measure(120, F);
      // F1 near the fundamental is biased upward by LPC; keep the tolerance wide
      expect(m.formants[0]).toBeGreaterThan(200);
      expect(Math.abs(m.formants[0] - F[0])).toBeLessThan(170);
      expect(Math.abs(m.formants[1] - F[1])).toBeLessThan(160);
    }
  });

  test("a loud transient does not derail the estimate (median over frames)", () => {

    const F: [number, number, number] = [700, 1300, 2500];
    const samples = synthVowel(120, [
      [F[0], 80],
      [F[1], 100],
      [F[2], 150],
    ]);
    // a 40 ms noise burst at the start, louder than the vowel, is one bad frame
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    for (let i = 200; i < 200 + Math.floor(0.04 * SR); i++) samples[i] = rnd() * 1.6;
    const buffer = { sampleRate: SR, length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
    const m = analyze(buffer);
    expect(Math.abs(m.formants[0] - F[0])).toBeLessThan(120);
    expect(Math.abs(m.formants[1] - F[1])).toBeLessThan(180);
  });
});

// ---- consonants: the features are calibrated on four synthetic signals a learner's take resembles
const CN = Math.floor(SR * 2);

function consonantBuffer(samples: Float32Array): AudioBuffer {
  return { sampleRate: SR, length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
}

function whiteNoise(seed: number): Float32Array {
  const x = new Float32Array(CN);
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < CN; i++) x[i] = 0.5 * rnd();
  return x;
}

function lowpass(x: Float32Array, fc: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * fc) / SR);
  const y = new Float32Array(x.length);
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    p = a * p + (1 - a) * x[i];
    y[i] = p;
  }
  return y;
}

function buzz(f0: number): Float32Array {
  const x = new Float32Array(CN);
  const period = Math.round(SR / f0);
  for (let i = 200; i < CN; i += period) x[i] = 1;
  return x;
}

function mix(a: Float32Array, b: Float32Array, gain: number): Float32Array {
  const y = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) y[i] = a[i] + gain * b[i];
  return y;
}

function normalize(x: Float32Array): Float32Array {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] /= m;
  return x;
}

describe("consonant diagnosis", () => {
  const featuresOf = (x: Float32Array) => analyzeConsonant(consonantBuffer(normalize(x)))!;

  test("white noise reads as a strong voiceless hiss (s)", () => {
    const f = featuresOf(whiteNoise(7));
    expect(f.centroidHz).toBeGreaterThan(3500);
    expect(f.flatness).toBeGreaterThan(0.2);
    expect(f.voicedFraction).toBeLessThan(0.2);
    const d = diagnoseConsonant("s", f)!;
    expect(d.score).toBeGreaterThanOrEqual(90);
    expect(d.checks.every((c) => c.ok)).toBe(true);
  });

  test("a low hiss reads as f, not s", () => {
    const f = featuresOf(lowpass(whiteNoise(8), 800));
    expect(f.centroidHz).toBeLessThan(3300);
    expect(diagnoseConsonant("f", f)!.score).toBeGreaterThanOrEqual(90);
    expect(diagnoseConsonant("s", f)!.checks.some((c) => !c.ok)).toBe(true);
  });

  test("a buzz without friction reads as an approximant (w)", () => {
    const f = featuresOf(buzz(120));
    expect(f.voicedFraction).toBeGreaterThan(0.8);
    expect(f.flatness).toBeLessThan(0.12);
    expect(diagnoseConsonant("w", f)!.score).toBe(100);
    expect(diagnoseConsonant("s", f)!.score).toBeLessThan(50);
  });

  test("a buzz with noise reads as a voiced fricative (z)", () => {
    const f = featuresOf(mix(buzz(120), whiteNoise(9), 0.15));
    expect(f.voicedFraction).toBeGreaterThan(0.5);
    expect(f.flatness).toBeGreaterThan(0.12);
    expect(diagnoseConsonant("z", f)!.score).toBeGreaterThanOrEqual(90);
  });

  test("stops have no first-pass profile", () => {
    expect(diagnoseConsonant("p", featuresOf(whiteNoise(10)))).toBeNull();
  });
});

// ---- whole-word: the stressed vowel is found by mapping the plan's timing onto the recording
function concat(parts: Float32Array[]): Float32Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe("word vowel check", () => {
  const silence = (sec: number) => new Float32Array(Math.floor(SR * sec));

  test("scores the stressed vowel at its place in a two-vowel word", () => {
    const a = synthVowel(120, [
      [700, 80],
      [1300, 100],
      [2500, 150],
    ]);
    const b = synthVowel(120, [
      [320, 80],
      [2400, 100],
      [3000, 150],
    ]);
    const samples = concat([silence(0.4), a, b, silence(0.4)]);
    const buffer = { sampleRate: SR, length: samples.length, numberOfChannels: 1, getChannelData: () => samples } as unknown as AudioBuffer;
    const plan = { t0: 0, t1: 1 };
    const first = scoreWordVowel(buffer, { ipa: "ɑ", t0: 0, t1: 0.5 }, plan, [700, 1300]);
    const second = scoreWordVowel(buffer, { ipa: "i", t0: 0.5, t1: 1 }, plan, [320, 2400]);
    expect(first.score).not.toBeNull();
    expect(second.score).not.toBeNull();
    expect(Math.abs(first.formants[0] - 700)).toBeLessThan(100);
    expect(Math.abs(second.formants[1] - 2400)).toBeLessThan(180);
    expect(first.score!).toBeGreaterThanOrEqual(80);
    expect(second.score!).toBeGreaterThanOrEqual(60);
    // the wrong target for the first vowel scores lower than its own
    expect(scoreWordVowel(buffer, { ipa: "ɑ", t0: 0, t1: 0.5 }, plan, [320, 2400]).score!).toBeLessThan(first.score!);
  });
});
