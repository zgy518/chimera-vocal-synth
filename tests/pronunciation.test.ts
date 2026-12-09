/**
 * The Learn mode's formant estimator (src/audio/pronunciation.ts). A synthetic vowel is a glottal
 * pulse train through cascaded two-pole resonators at known formants; `analyze` must recover F1/F2
 * in the right neighbourhood. This catches the LPC sign and peak-order regressions that made the
 * estimate land between formants (or report F2 as F1).
 */
import { describe, expect, test } from "bun:test";
import { analyze, scoreVowel } from "../src/audio/pronunciation.ts";

const SR = 16000;

function synthVowel(f0: number, formants: [number, number][]): Float32Array {
  const dur = 0.6;
  const n = Math.floor(SR * dur);
  const src = new Float32Array(n);
  const period = Math.round(SR / f0);
  for (let i = 200; i < n; i += period) src[i] = 1; // glottal pulse train, after a short lead-in
  let sig = src;
  for (const [F, bw] of formants) {
    const r = Math.exp((-Math.PI * bw) / SR);
    const c = 2 * r * Math.cos((2 * Math.PI * F) / SR);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = sig[i] + c * (i > 0 ? y[i - 1] : 0) - r * r * (i > 1 ? y[i - 2] : 0);
    sig = y;
  }
  let m = 0;
  for (const v of sig) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < n; i++) sig[i] /= m;
  return sig;
}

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
