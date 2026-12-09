/**
 * Recording the learner's voice and measuring it, for Learn mode (browser only, via getUserMedia).
 * A short clip is captured from the microphone; its loudest voiced frame gives a pitch
 * (autocorrelation) and formants (LPC envelope peaks). A vowel is graded against the calibrated
 * target formants in the same log-F1/log-F2 metric the vowel map uses. Nothing here runs in the
 * audio thread or the plugin.
 */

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
  const minLag = Math.floor(sr / 500);
  const maxLag = Math.min(x.length - 2, Math.floor(sr / 60));
  if (maxLag <= minLag) return 0;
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
  if (r0 <= 1e-9) return 0;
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
  return bestC >= 0.4 && bestLag > 0 ? sr / bestLag : 0;
}

/** F1, F2, F3 (Hz) from the peaks of the LPC spectral envelope, order 12. */
function lpcFormants(frame: Float32Array, sr: number): number[] {
  const p = 14;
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
