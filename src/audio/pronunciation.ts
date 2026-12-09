/**
 * Recording the learner's voice and measuring it, for Learn mode (browser only, via getUserMedia).
 * A short clip is captured from the microphone; its loudest voiced frame gives a pitch
 * (autocorrelation) and formants (LPC envelope peaks). A vowel is graded against the calibrated
 * target formants in the same log-F1/log-F2 metric the vowel map uses. A consonant's loud frames
 * give voicing and friction (spectral centroid, flatness above 2 kHz, F3), checked against a wide
 * per-sound profile: advice to try, not an exam grade. Nothing here runs in the audio thread or the
 * plugin.
 */

import { fft } from "./sampleAnalyser.ts";

export interface Measurement {
  /** a periodic frame with a plausible pitch was found */
  voiced: boolean;
  /** Hz (0 when unvoiced) */
  f0: number;
  /** F1, F2, F3 in Hz, ascending; a 0 marks one not found */
  formants: number[];
  /** RMS of the analysed frame */
  rms: number;
}

/** Record up to `ms` of microphone audio and decode it to a mono buffer. */
export async function recordClip(ms = 2500): Promise<AudioBuffer> {
  const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  if (!media || !media.getUserMedia) throw new Error("This browser can't reach the microphone. Open the page on localhost or HTTPS.");
  if (typeof MediaRecorder === "undefined") throw new Error("This browser can't record audio.");
  const stream = await media.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  try {
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: BlobPart[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
    });
    rec.start();
    await new Promise((r) => setTimeout(r, ms));
    rec.stop();
    const blob = await stopped;
    const ctx = new AudioContext();
    try {
      return await ctx.decodeAudioData(await blob.arrayBuffer());
    } finally {
      void ctx.close();
    }
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

let playCtx: AudioContext | null = null;
let playSrc: AudioBufferSourceNode | null = null;
/** Play a recorded clip back through the speakers (stopping any clip already playing). */
export function playClip(buffer: AudioBuffer): void {
  if (typeof AudioContext === "undefined") return;
  playCtx ??= new AudioContext();
  void playCtx.resume();
  stopClip();
  const src = playCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(playCtx.destination);
  src.onended = () => {
    if (playSrc === src) playSrc = null;
  };
  playSrc = src;
  src.start();
}
/** Stop the clip now playing, if any (so it isn't picked up by a recording). */
export function stopClip(): void {
  if (!playSrc) return;
  try {
    playSrc.stop();
  } catch {
    /* already stopped */
  }
  playSrc = null;
}

/** Measure the clip: pitch and formants as the median over its loudest voiced frames. */
export function analyze(buffer: AudioBuffer): Measurement {
  const sr = buffer.sampleRate;
  const mono = monoOf(buffer);
  const n = mono.length;
  const win = Math.min(n, Math.round(0.045 * sr));
  if (!win) return { voiced: false, f0: 0, formants: [0, 0, 0], rms: 0 };
  const hop = Math.max(1, Math.round(win / 2));
  // per-frame energy; the loudest frames within ~20 dB of the peak, up to 16, are the vowel's sustained
  // part. The 1 % floor keeps the vowel even when a loud transient (a click, a plosive) tops the peak;
  // the median over the 16 then discards the transient's frame or two.
  const frames: { start: number; energy: number }[] = [];
  let maxE = 0;
  for (let start = 0; start + win <= n; start += hop) {
    let e = 0;
    for (let i = 0; i < win; i++) e += mono[start + i] * mono[start + i];
    frames.push({ start, energy: e });
    if (e > maxE) maxE = e;
  }
  if (maxE <= 1e-9) return { voiced: false, f0: 0, formants: [0, 0, 0], rms: 0 };
  const loud = frames
    .filter((f) => f.energy >= 0.01 * maxE)
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 16);
  // the median across frames rejects one bad (transient or noisy) frame; a single loud frame is the fallback
  const f0s: number[] = [];
  const fs: number[][] = [[], [], []];
  for (const fr of loud) {
    const frame = mono.subarray(fr.start, fr.start + win);
    const f0 = pitch(frame, sr);
    if (f0 > 0) f0s.push(f0);
    const fm = lpcFormants(frame, sr);
    for (let i = 0; i < 3; i++) if (fm[i] > 0) fs[i].push(fm[i]);
  }
  const f0 = median(f0s);
  return { voiced: f0 > 0, f0, formants: [median(fs[0]), median(fs[1]), median(fs[2])], rms: Math.sqrt(maxE / win) };
}

/** What a sustained consonant's loudest frames measure: noise vs voicing, and where the noise sits. */
export interface ConsonantFeatures {
  /** spectral centroid of the friction, Hz */
  centroidHz: number;
  /** spectral flatness above 2 kHz (1 = noise, near 0 = harmonics) */
  flatness: number;
  /** share of the loud frames with a pitch (0..1) */
  voicedFraction: number;
  /** median F3 of the voiced frames, Hz (0 when none) */
  f3: number;
  rms: number;
  /** how long the loud part lasted, ms */
  activeMs: number;
}

export interface Localized {
  en: string;
  zh: string;
}

export interface ConsonantCheck {
  label: Localized;
  ok: boolean;
}

/** A heuristic read of a consonant recording: checks and what to change, not an exam score. */
export interface ConsonantDiagnosis {
  score: number;
  checks: ConsonantCheck[];
  tips: Localized[];
  features: ConsonantFeatures;
}

/** Measure a consonant clip: spectral centroid, noise flatness, voicing and F3 of its loud frames. */
export function analyzeConsonant(buffer: AudioBuffer): ConsonantFeatures | null {
  const sr = buffer.sampleRate;
  const mono = monoOf(buffer);
  const n = mono.length;
  const win = Math.min(n, Math.round(0.045 * sr));
  if (win < 64) return null;
  const hop = Math.max(1, Math.round(win / 2));
  const frames: { start: number; energy: number }[] = [];
  let maxE = 0;
  for (let start = 0; start + win <= n; start += hop) {
    let e = 0;
    for (let i = 0; i < win; i++) e += mono[start + i] * mono[start + i];
    frames.push({ start, energy: e });
    if (e > maxE) maxE = e;
  }
  if (maxE <= 1e-9) return null;
  const active = frames
    .filter((f) => f.energy >= 0.01 * maxE)
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 20);
  if (!active.length) return null;
  const nfft = 1 << Math.ceil(Math.log2(win * 2));
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const window = new Float64Array(win);
  for (let i = 0; i < win; i++) window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (win - 1));
  const binHz = sr / nfft;
  const loK = Math.max(1, Math.round(80 / binHz));
  const hiK = Math.min(nfft / 2 - 1, Math.floor(Math.min(10000, sr / 2 - binHz) / binHz));
  const hfK = Math.max(loK, Math.round(2000 / binHz));
  const centroids: number[] = [];
  const flats: number[] = [];
  const f3s: number[] = [];
  let voicedCount = 0;
  let rmsSum = 0;
  for (const fr of active) {
    const frame = mono.subarray(fr.start, fr.start + win);
    rmsSum += Math.sqrt(fr.energy / win);
    if (periodicity(frame, sr).c >= 0.28) voicedCount++;
    const f3 = lpcFormants(frame, sr)[2];
    if (f3 > 0) f3s.push(f3);
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < win; i++) re[i] = frame[i] * window[i];
    fft(re, im);
    let weighted = 0;
    let magnitude = 0;
    let logSum = 0;
    let powerSum = 0;
    let flatCount = 0;
    for (let k = loK; k <= hiK; k++) {
      const mag = Math.hypot(re[k], im[k]);
      const power = mag * mag;
      weighted += k * binHz * mag;
      magnitude += mag;
      if (k >= hfK) {
        logSum += Math.log(power + 1e-20);
        powerSum += power;
        flatCount++;
      }
    }
    if (magnitude > 1e-12) centroids.push(weighted / magnitude);
    if (flatCount > 1 && powerSum > 0) flats.push(Math.exp(logSum / flatCount) / (powerSum / flatCount));
  }
  return {
    centroidHz: median(centroids),
    flatness: median(flats),
    voicedFraction: active.length ? voicedCount / active.length : 0,
    f3: median(f3s),
    rms: rmsSum / active.length,
    activeMs: Math.round((active.length * hop * 1000) / sr),
  };
}

const L = (en: string, zh: string): Localized => ({ en, zh });

interface Profile {
  voiced: boolean;
  friction: boolean;
  centroid?: [number, number];
  f3?: [number, number];
  tips: {
    voiced?: Localized;
    unvoiced?: Localized;
    high?: Localized;
    low?: Localized;
    friction?: Localized;
    noFriction?: Localized;
    f3High?: Localized;
    f3Low?: Localized;
    weak?: Localized;
  };
}

/**
 * The sounds with a first-pass diagnosis. Ranges are wide (a body preset moves the spectrum) and
 * the result is advice, not a grade; stops and affricates are left out (a burst needs its own rule).
 */
const PROFILES: Record<string, Profile> = {
  s: {
    voiced: false,
    friction: true,
    centroid: [3500, 10000],
    tips: {
      voiced: L("Keep the vocal folds off: /s/ is only a hiss.", "声带别振动：/s/ 只出气，不发声。"),
      weak: L("The hiss is weak: raise the tip near the alveolar ridge and squeeze the air out.", "摩擦太弱：舌尖靠近上齿龈，把气从窄缝挤出来。"),
      low: L("The hiss is dull: raise the tip closer to the alveolar ridge.", "摩擦太闷：舌尖抬高、靠近上齿龈，嘶声会更尖。"),
    },
  },
  z: {
    voiced: true,
    friction: true,
    centroid: [3200, 10000],
    tips: {
      unvoiced: L("Let the vocal folds buzz: /z/ is /s/ with voice.", "声带要振动：/z/ 和 /s/ 只差这一点。"),
      weak: L("Add friction on top of the voice: raise the tip near the ridge.", "摩擦太弱：舌尖靠近齿龈，同时让声带振动。"),
      low: L("The friction is too far back or too dull: move the tip to the alveolar ridge.", "位置太靠后/太闷：舌尖靠近上齿龈。"),
    },
  },
  "ʃ": {
    voiced: false,
    friction: true,
    centroid: [1500, 3800],
    tips: {
      voiced: L("Keep the vocal folds off: /ʃ/ is voiceless.", "声带别振动：/ʃ/ 是清音。"),
      high: L("Too close to /s/: pull the tongue back, round the lips a little.", "太像 /s/：舌尖后缩、舌面靠近硬腭，嘴唇略圆。"),
      low: L("Too dull: raise the tongue body nearer the hard palate.", "摩擦太闷：舌面再抬高一点。"),
      weak: L("The friction is weak: round the lips and let the air rub across the tongue.", "摩擦太弱：嘴唇略圆，让气流从舌面摩擦出来。"),
    },
  },
  "ʒ": {
    voiced: true,
    friction: true,
    centroid: [1400, 3800],
    tips: {
      unvoiced: L("Let the vocal folds buzz: /ʒ/ is voiced.", "声带要振动：/ʒ/ 是浊音。"),
      high: L("Too close to /z/: pull the tongue back and round the lips a little.", "太像 /z/：舌尖后缩、嘴唇略圆。"),
      low: L("Too dull: raise the tongue body nearer the hard palate.", "摩擦太闷：舌面再抬高。"),
      weak: L("The friction is weak: round the lips and let the air rub.", "摩擦太弱：嘴唇略圆，让气流摩擦。"),
    },
  },
  "θ": {
    voiced: false,
    friction: true,
    centroid: [1800, 4600],
    tips: {
      voiced: L("Keep the vocal folds off: /θ/ is voiceless.", "声带别振动：/θ/ 是清音。"),
      high: L("Too close to /s/: put the tip between the teeth and let the air spread, more lightly.", "太像 /s/：舌尖伸到上下齿之间，气流更散、更轻。"),
      low: L("The air is too weak or blocked: rest the tip between the teeth, don't seal it.", "气流太弱/太堵：舌尖轻放在齿间，别堵住。"),
      weak: L("Too little friction: rest the tip between the teeth and let the air slip through.", "摩擦太弱：舌尖轻放在上下齿之间，让气从缝里出来。"),
    },
  },
  "ð": {
    voiced: true,
    friction: true,
    centroid: [1500, 4600],
    tips: {
      unvoiced: L("Let the vocal folds buzz: /ð/ is voiced.", "声带要振动：/ð/ 是浊音。"),
      high: L("Too close to /z/: put the tip between the teeth.", "太像 /z/：舌尖伸到齿间。"),
      low: L("The air is too weak: rest the tip between the teeth.", "气流太弱：舌尖轻放在齿间。"),
      weak: L("Too little friction: rest the tip between the teeth and let the air rub.", "摩擦太弱：舌尖轻放在齿间，让气摩擦。"),
    },
  },
  f: {
    voiced: false,
    friction: true,
    centroid: [400, 3300],
    tips: {
      voiced: L("Keep the vocal folds off: /f/ is voiceless.", "声带别振动：/f/ 是清音。"),
      high: L("Touch the lower lip to the upper teeth: don't blow straight between the lips.", "下唇要贴住上齿：别让气流直接从双唇间出来。"),
      low: L("The friction is dull: touch the lower lip lightly to the upper teeth.", "摩擦太闷：下唇轻贴上齿，气从缝里出来。"),
      weak: L("Too little friction: touch the lower lip to the upper teeth.", "摩擦太弱：下唇轻触上齿。"),
    },
  },
  v: {
    voiced: true,
    friction: true,
    centroid: [400, 3600],
    tips: {
      unvoiced: L("Let the vocal folds buzz: /v/ is voiced.", "声带要振动：/v/ 是浊音。"),
      high: L("Touch the upper teeth to the lower lip: this isn't a /w/.", "上齿轻触下唇：这不是 /w/ 的双唇音。"),
      low: L("The friction is dull: touch the upper teeth to the lower lip.", "摩擦太闷：上齿轻触下唇。"),
      weak: L("Too little friction: touch the upper teeth to the lower lip and keep the voice on.", "摩擦太弱：上齿轻触下唇，声带和摩擦一起出来。"),
    },
  },
  h: {
    voiced: false,
    friction: true,
    tips: {
      voiced: L("Keep the vocal folds off: /h/ is only breath.", "声带别振动：/h/ 只是呼气。"),
      weak: L("The breath is weak: let a real puff of air out of the throat.", "气流太弱：从喉咙送出一口气。"),
    },
  },
  w: {
    voiced: true,
    friction: false,
    tips: {
      unvoiced: L("Let the vocal folds buzz.", "声带要振动。"),
      friction: L("/w/ has no friction: round the lips and glide; don't let the teeth touch the lip.", "/w/ 没有摩擦：双唇收圆滑过去，别让牙齿碰唇。"),
    },
  },
  j: {
    voiced: true,
    friction: false,
    tips: {
      unvoiced: L("Let the vocal folds buzz.", "声带要振动。"),
      friction: L("/j/ has no friction: bring the tongue near the palate, don't squeeze a gap.", "/j/ 没有摩擦：舌面接近硬腭就行，别挤窄缝。"),
    },
  },
  l: {
    voiced: true,
    friction: false,
    f3: [2200, 3800],
    tips: {
      unvoiced: L("Let the vocal folds buzz.", "声带要振动。"),
      friction: L("/l/ has no friction: touch the tip to the ridge; the air goes round the tongue.", "/l/ 没有摩擦：舌尖抵住齿龈，气流从舌侧出。"),
      f3High: L("Rest the tip on the ridge; no need to curl it.", "舌尖抵住上齿龈就好，不用卷。"),
      f3Low: L("Too close to /ɹ/: rest the tip on the ridge, don't pull it back.", "太像 /ɹ/：舌尖抵住上齿龈，不要后卷。"),
    },
  },
  "ɹ": {
    voiced: true,
    friction: false,
    f3: [1200, 2300],
    tips: {
      unvoiced: L("Let the vocal folds buzz.", "声带要振动。"),
      friction: L("/ɹ/ has no friction: the tip comes near the ridge without touching.", "/ɹ/ 没有摩擦：舌尖接近齿龈但不接触。"),
      f3High: L("Too close to /l/: pull the tip back and raise the tongue body; F3 should fall.", "太像 /l/：舌尖后卷、舌身抬高，F3 会更低。"),
      f3Low: L("Don't curl the tip too far: near the ridge without touching is enough.", "舌尖别卷太深：接近齿龈但不接触即可。"),
    },
  },
};

/** Friction counts when the spectrum above 2 kHz is noise-like; calibrated on white and harmonic noise. */
const FRICTION_FLATNESS = 0.12;

/** Read the features against the sound's profile: a few checks and what to change. */
export function diagnoseConsonant(ipa: string, x: ConsonantFeatures): ConsonantDiagnosis | null {
  const p = PROFILES[ipa];
  if (!p) return null;
  const checks: ConsonantCheck[] = [];
  const tips: Localized[] = [];
  const voicedOk = p.voiced ? x.voicedFraction >= 0.35 : x.voicedFraction < 0.35;
  checks.push({ label: p.voiced ? L("voiced", "声带振动") : L("voiceless", "声带不振动"), ok: voicedOk });
  if (!voicedOk) {
    // the tip names the correction: a voiced sound needs voice, a voiceless one must lose it
    const tip = p.voiced ? p.tips.unvoiced : p.tips.voiced;
    if (tip) tips.push(tip);
  }
  const friction = x.flatness >= FRICTION_FLATNESS;
  if (p.friction) {
    checks.push({ label: L("friction", "有摩擦声"), ok: friction });
    if (!friction && p.tips.weak) tips.push(p.tips.weak);
  } else {
    checks.push({ label: L("no friction", "无摩擦"), ok: !friction });
    if (friction && p.tips.friction) tips.push(p.tips.friction);
  }
  if (p.centroid) {
    const [lo, hi] = p.centroid;
    const ok = x.centroidHz >= lo && x.centroidHz <= hi;
    checks.push({ label: L("place (spectral centroid)", "位置（谱重心）"), ok });
    if (!ok) {
      const tip = x.centroidHz > hi ? p.tips.high : p.tips.low;
      if (tip) tips.push(tip);
    }
  }
  if (p.f3 && x.f3 > 0 && x.voicedFraction >= 0.35) {
    const [lo, hi] = p.f3;
    const ok = x.f3 >= lo && x.f3 <= hi;
    checks.push({ label: L("tongue shape (F3)", "舌位（F3）"), ok });
    if (!ok) {
      const tip = x.f3 > hi ? p.tips.f3High : p.tips.f3Low;
      if (tip) tips.push(tip);
    }
  }
  if (x.activeMs < 250) tips.push(L("Hold the sound a little longer and record again.", "把这个音拉长一点再录一次。"));
  const score = checks.length ? Math.round((100 * checks.filter((c) => c.ok).length) / checks.length) : 0;
  return { score, checks, tips, features: x };
}

/** The stressed vowel inside a whole-word recording, measured against its calibrated target. */
export interface WordVowelResult {
  ipa: string;
  /** 0..100, null when no voiced formants were found */
  score: number | null;
  formants: number[];
  voiced: boolean;
}

/**
 * Score a word's stressed vowel from one recording. The plan's segment times are mapped onto the
 * recorded active span (the learner's own pace cancels out), and the loudest frames inside that
 * window are measured. A whole-word grade, not a per-phoneme forced alignment: advice to try.
 */
export function scoreWordVowel(
  buffer: AudioBuffer,
  vowel: { ipa: string; t0: number; t1: number },
  plan: { t0: number; t1: number },
  target: number[] | null,
): WordVowelResult {
  const empty = (): WordVowelResult => ({ ipa: vowel.ipa, score: null, formants: [0, 0, 0], voiced: false });
  const sr = buffer.sampleRate;
  const mono = monoOf(buffer);
  const n = mono.length;
  const win = Math.min(n, Math.round(0.045 * sr));
  if (win < 64) return empty();
  const hop = Math.max(1, Math.round(win / 2));
  const frames: { start: number; energy: number }[] = [];
  let maxE = 0;
  for (let start = 0; start + win <= n; start += hop) {
    let e = 0;
    for (let i = 0; i < win; i++) e += mono[start + i] * mono[start + i];
    frames.push({ start, energy: e });
    if (e > maxE) maxE = e;
  }
  if (maxE <= 1e-9) return empty();
  const active = frames.filter((f) => f.energy >= 0.01 * maxE);
  if (!active.length) return empty();
  const recT0 = active[0].start / sr;
  const recT1 = (active[active.length - 1].start + win) / sr;
  const planDur = Math.max(1e-6, plan.t1 - plan.t0);
  const frac0 = Math.min(1, Math.max(0, (vowel.t0 - plan.t0) / planDur));
  const frac1 = Math.min(1, Math.max(frac0, (vowel.t1 - plan.t0) / planDur));
  const w0 = recT0 + frac0 * (recT1 - recT0);
  const w1 = recT0 + frac1 * (recT1 - recT0);
  let sel = active.filter((f) => {
    const c = (f.start + win / 2) / sr;
    return c >= w0 && c <= w1;
  });
  if (!sel.length) {
    const mid = (w0 + w1) / 2;
    let best = active[0];
    for (const f of active) if (Math.abs((f.start + win / 2) / sr - mid) < Math.abs((best.start + win / 2) / sr - mid)) best = f;
    sel = [best];
  }
  sel = sel.slice().sort((a, b) => b.energy - a.energy).slice(0, 16);
  let voicedFrames = 0;
  const fs: number[][] = [[], [], []];
  for (const fr of sel) {
    const frame = mono.subarray(fr.start, fr.start + win);
    if (pitch(frame, sr) > 0) voicedFrames++;
    const fm = lpcFormants(frame, sr);
    for (let i = 0; i < 3; i++) if (fm[i] > 0) fs[i].push(fm[i]);
  }
  const formants = [median(fs[0]), median(fs[1]), median(fs[2])];
  const valid = !!target && target.length >= 2 && formants[0] > 0 && formants[1] > 0;
  return { ipa: vowel.ipa, score: valid ? scoreVowel(target, formants) : null, formants, voiced: voicedFrames > 0 };
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const a = xs.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : 0.5 * (a[m - 1] + a[m]);
}

/** Grade a vowel 0–100 by how close the measured formants are to the calibrated target. */
export function scoreVowel(target: number[] | null | undefined, actual: number[]): number {
  if (!target || target.length < 2 || !actual[0] || !actual[1] || !target[0] || !target[1]) return 0;
  // the vowel map's metric: F1 matters more than F2 (a factor of 2.2 in log space)
  const d = Math.hypot(Math.log(actual[0] / target[0]) * 2.2, Math.log(actual[1] / target[1]));
  return Math.round(100 * Math.exp(-(d * d) / (2 * 0.55 * 0.55)));
}

function monoOf(buffer: AudioBuffer): Float32Array {
  const a = buffer.getChannelData(0);
  if (buffer.numberOfChannels < 2) return a;
  const b = buffer.getChannelData(1);
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = 0.5 * (a[i] + b[i]);
  return out;
}

/** Pitch (Hz) by normalized autocorrelation, or 0 when the frame isn't periodic. */
function pitch(x: Float32Array, sr: number): number {
  const p = periodicity(x, sr);
  return p.c >= 0.4 ? p.f0 : 0;
}

/**
 * The best normalized autocorrelation of the frame and the frequency of its lag. Voiced
 * fricatives carry noise over the buzz, so their correlation is lower than a vowel's: the
 * consonant analysis uses its own, looser threshold.
 */
function periodicity(x: Float32Array, sr: number): { c: number; f0: number } {
  const minLag = Math.floor(sr / 500);
  const maxLag = Math.min(x.length - 2, Math.floor(sr / 60));
  if (maxLag <= minLag) return { c: 0, f0: 0 };
  let mean = 0;
  for (let i = 0; i < x.length; i++) mean += x[i];
  mean /= x.length;
  const w = new Float32Array(x.length);
  let r0 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] - mean;
    w[i] = v;
    r0 += v * v;
  }
  if (r0 <= 1e-9) return { c: 0, f0: 0 };
  let bestLag = 0;
  let bestC = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    let e = 0;
    for (let i = 0; i < w.length - lag; i++) {
      c += w[i] * w[i + lag];
      e += w[i + lag] * w[i + lag];
    }
    const norm = Math.sqrt(r0 * e);
    const nc = norm > 1e-9 ? c / norm : 0;
    if (nc > bestC) {
      bestC = nc;
      bestLag = lag;
    }
  }
  return { c: bestC, f0: bestLag > 0 ? sr / bestLag : 0 };
}

/** F1, F2, F3 (Hz) from the peaks of the LPC spectral envelope. */
function lpcFormants(frame: Float32Array, sr: number): number[] {
  // the order has to follow the bandwidth: at 48 kHz the 14 that works at 16 kHz misses F1 of
  // close vowels (i, u) altogether, so scale it with the sample rate (14 at 16 kHz, 42 at 48 kHz)
  const p = Math.max(12, Math.min(48, Math.round((14 * sr) / 16000)));
  const n = frame.length;
  if (n < p + 2) return [0, 0, 0];
  // pre-emphasis, then a Hamming window
  const y = new Float64Array(n);
  y[0] = frame[0];
  for (let i = 1; i < n; i++) y[i] = frame[i] - 0.97 * frame[i - 1];
  for (let i = 0; i < n; i++) y[i] *= 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (n - 1));
  // autocorrelation, r[0..p]
  const r = new Float64Array(p + 1);
  for (let k = 0; k <= p; k++) {
    let s = 0;
    for (let i = k; i < n; i++) s += y[i] * y[i - k];
    r[k] = s;
  }
  if (r[0] <= 1e-9) return [0, 0, 0];
  // Levinson–Durbin → LPC coefficients a[1..p] (A(z) = 1 + Σ a[j] z⁻ʲ)
  const a = new Float64Array(p + 1);
  let err = r[0];
  for (let i = 1; i <= p; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc -= a[j] * r[i - j];
    const k = acc / err;
    const prev = a.slice();
    a[i] = k;
    for (let j = 1; j < i; j++) a[j] = prev[j] - k * prev[i - j];
    err *= 1 - k * k;
    if (err <= 1e-12) break;
  }
  // the envelope |1/A(e^jω)| on a 5 Hz grid; local maxima are formant candidates
  const fMin = 90;
  const fMax = Math.min(5000, sr / 2 - 5);
  const step = 5;
  const freqs: number[] = [];
  const mags: number[] = [];
  for (let f = fMin; f <= fMax; f += step) {
    const w = (2 * Math.PI * f) / sr;
    // the all-pole model is 1 / (1 − Σ a[j] e^{−jωj}); its magnitude peaks at the formants
    let re = 1;
    let im = 0;
    for (let j = 1; j <= p; j++) {
      re -= a[j] * Math.cos(w * j);
      im += a[j] * Math.sin(w * j);
    }
    freqs.push(f);
    mags.push(1 / (re * re + im * im + 1e-12));
  }
  const peaks: { f: number; m: number }[] = [];
  for (let i = 1; i < mags.length - 1; i++) {
    if (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1]) peaks.push({ f: freqs[i], m: mags[i] });
  }
  // formants are the lowest few strong peaks in frequency order: F1, then the next above it, etc.
  const inFormants = peaks.filter((q) => q.f >= 120);
  const maxMag = inFormants.reduce((m, q) => Math.max(m, q.m), 0) || 1;
  const strong = inFormants.filter((q) => q.m >= 0.03 * maxMag).sort((a, b) => a.f - b.f);
  const first = (lo: number, hi: number): number => strong.find((q) => q.f >= lo && q.f <= hi)?.f ?? 0;
  const f1 = first(200, 1100) || first(120, 1100);
  const f2 = f1 ? (strong.find((q) => q.f > f1 * 1.15 && q.f <= 3200)?.f ?? 0) : first(700, 3200);
  const f3 = f2 ? (strong.find((q) => q.f > f2 * 1.15 && q.f <= 4800)?.f ?? 0) : 0;
  return [f1, f2, f3];
}
