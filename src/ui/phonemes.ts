/**
 * The Learn mode's English phoneme data and the static posture each one makes. Posture is the
 * articulation the engine would settle at for that sound: vowels come straight from the calibrated
 * `VOWEL_TARGETS` table; consonants are approximated by blending the gesture plan's targets at the
 * consonant's midpoint, mirroring the engine's own `GestureScore::blend` (crates/chimera/src/
 * control/score.rs). Nothing here touches the engine at module load.
 */
import {
  NEUTRAL,
  VOWEL_TARGETS,
  ARTIC_KEYS,
  activation,
  planUtterance,
  tokenizeIpa,
  restTip,
  type BodyMix,
  type HumanArtic,
  type ArticKey,
  type PlannedSegment,
} from "../wasm/engine.ts";
import { bodyWeights } from "./body.ts";

export interface LearnPhoneme {
  ipa: string;
  kind: "vowel" | "consonant";
  /** example word, shown beside the symbol */
  example: string;
  /** Chinese hint — DOM only, never drawn on the canvas (its Hershey font has no CJK) */
  zh: string;
  /** planned-segment IPAs this phoneme sounds as (so the "sounding now" highlight can match) */
  sounds: string[];
  /** vowel only: the monophthong whose calibrated posture to show (diphthongs use their first part) */
  target?: string;
}

const v = (ipa: string, example: string, zh: string, target?: string, sounds?: string[]): LearnPhoneme => ({
  ipa,
  kind: "vowel",
  example,
  zh,
  target,
  sounds: sounds ?? [ipa],
});

const c = (ipa: string, example: string, zh: string, sounds?: string[]): LearnPhoneme => ({
  ipa,
  kind: "consonant",
  example,
  zh,
  sounds: sounds ?? [ipa],
});

/** English vowels (RP/GA-ish), with a Chinese hint for each. */
export const VOWELS_LEARN: LearnPhoneme[] = [
  v("i", "see", "舌位高而前，嘴角向两边展开，像“衣”但更紧更亮。"),
  v("ɪ", "sit", "舌位较高较前但放松，介于“衣”和“诶”之间，短促。"),
  v("ɛ", "bed", "舌位半高偏前，嘴自然半张，像“诶”。"),
  v("æ", "cat", "舌位低而前，下巴放下、嘴张大，像前一点的“阿”。"),
  v("ɑ", "father", "舌位低而后，口腔张大，喉咙放松，像“啊”。"),
  v("ʌ", "cup", "舌位居中稍后、偏低，口微张，短促的“啊”。"),
  v("ɔ", "law", "舌位后、半低，嘴唇略收圆。"),
  v("ʊ", "book", "舌位后、较高但放松，嘴唇收圆，短促。"),
  v("u", "food", "舌位高而后，嘴唇用力收圆，像“乌”。"),
  v("ə", "about", "中央元音，舌头放松居中，最轻最短（常出现在非重读音节）。"),
  v("ɝ", "bird", "卷舌的中央元音，舌尖微卷、嘴唇略展（美式儿化音）。"),
  v("eɪ", "day", "双元音：从 /e/ 滑向 /ɪ/，嘴由半开变窄。", "e", ["eɪ", "e", "ɪ"]),
  v("aɪ", "my", "双元音：从 /a/ 滑向 /ɪ/，口由大开到收窄。", "a", ["aɪ", "a", "ɪ"]),
  v("ɔɪ", "boy", "双元音：从 /ɔ/ 滑向 /ɪ/，嘴唇由圆变展。", "ɔ", ["ɔɪ", "ɔ", "ɪ"]),
  v("aʊ", "now", "双元音：从 /a/ 滑向 /ʊ/，嘴唇由展开到收圆。", "a", ["aʊ", "a", "ʊ"]),
  v("oʊ", "go", "双元音：从 /o/ 滑向 /ʊ/，嘴唇保持圆并收拢。", "o", ["oʊ", "o", "ʊ"]),
];

/** English consonants, with a Chinese hint for each. */
export const CONSONANTS_LEARN: LearnPhoneme[] = [
  c("p", "pea", "双唇紧闭、憋气后突然放开，送气，声带不振动。"),
  c("b", "bee", "双唇紧闭后放开，声带振动。"),
  c("t", "tea", "舌尖抵住上齿龈，然后突然放开，送气，声带不振动。"),
  c("d", "deed", "舌尖抵住上齿龈后放开，声带振动。"),
  c("k", "key", "舌根抵住软腭，然后突然放开，送气，声带不振动。"),
  c("g", "go", "舌根抵住软腭后放开，声带振动。"),
  c("f", "fee", "上齿轻触下唇，气流从缝隙摩擦而出，声带不振动。"),
  c("v", "vee", "上齿轻触下唇，摩擦出声，声带振动。"),
  c("θ", "think", "舌尖轻放在上下齿之间，送气摩擦，声带不振动。"),
  c("ð", "this", "舌尖轻放在上下齿之间，摩擦，声带振动。"),
  c("s", "see", "舌尖接近上齿龈，气流从窄缝摩擦，声带不振动。"),
  c("z", "zoo", "舌尖接近上齿龈，摩擦有声，声带振动。"),
  c("ʃ", "she", "舌尖稍靠后接近硬腭，嘴唇略圆，摩擦，声带不振动。"),
  c("ʒ", "vision", "与 /ʃ/ 相同但声带振动。"),
  c("h", "hay", "声门送气摩擦，口腔停留在后面元音的位置。"),
  c("tʃ", "cheese", "舌尖先抵上齿龈，再滑向 /ʃ/，声带不振动。", ["tʃ", "t", "ʃ"]),
  c("dʒ", "jam", "同 /tʃ/ 但声带振动。", ["dʒ", "d", "ʒ"]),
  c("m", "me", "双唇闭合，气流从鼻腔出来，声带振动。"),
  c("n", "no", "舌尖抵住上齿龈，气流从鼻腔出来，声带振动。"),
  c("ŋ", "sing", "舌根抵住软腭，气流从鼻腔出来，声带振动。"),
  c("l", "lee", "舌尖抵住上齿龈，气流从舌头两侧流出，声带振动。"),
  c("ɹ", "red", "舌尖接近齿龈但不接触，舌尖微卷、嘴唇略圆，声带振动。"),
  c("w", "we", "双唇收圆、舌根抬高，快速滑向后面的元音，声带振动。"),
  c("j", "yes", "舌面接近硬腭，快速滑向后面的元音，声带振动。"),
];

/**
 * The British symbol for the same sound, shown beside the American one as a reference. British
 * has extra vowels (ɒ lot, ɪə near, eə hair, ʊə tour) that arrive with the UK audio pack; ɹ is
 * written r, and the r-coloured vowels ɝ become ɜː.
 */
const UK_SYMBOL: Record<string, string> = {
  i: "iː",
  "ɪ": "ɪ",
  "ɛ": "e",
  "æ": "æ",
  "ɑ": "ɑː",
  "ʌ": "ʌ",
  "ɔ": "ɔː",
  "ʊ": "ʊ",
  u: "uː",
  "ə": "ə",
  "ɝ": "ɜː",
  "eɪ": "eɪ",
  "aɪ": "aɪ",
  "ɔɪ": "ɔɪ",
  "aʊ": "aʊ",
  "oʊ": "əʊ",
  p: "p",
  b: "b",
  t: "t",
  d: "d",
  k: "k",
  g: "g",
  f: "f",
  v: "v",
  "θ": "θ",
  "ð": "ð",
  s: "s",
  z: "z",
  "ʃ": "ʃ",
  "ʒ": "ʒ",
  h: "h",
  "tʃ": "tʃ",
  "dʒ": "dʒ",
  m: "m",
  n: "n",
  "ŋ": "ŋ",
  l: "l",
  "ɹ": "r",
  w: "w",
  j: "j",
};

/** The British symbol for the sound (the same as the American when there is no difference). */
export function ukIpa(p: LearnPhoneme): string {
  return UK_SYMBOL[p.ipa] ?? p.ipa;
}

/** A few more words with each sound, for the Selected panel's quick drills. */
const DRILLS: Record<string, string[]> = {
  i: ["see", "tea", "need"],
  "ɪ": ["sit", "ship", "bit"],
  "ɛ": ["bed", "red", "pen"],
  "æ": ["cat", "bad", "hand"],
  "ɑ": ["father", "car", "hot"],
  "ʌ": ["cup", "luck", "bus"],
  "ɔ": ["law", "door", "more"],
  "ʊ": ["book", "good", "put"],
  u: ["food", "blue", "two"],
  "ə": ["about", "sofa", "teacher"],
  "ɝ": ["bird", "work", "nurse"],
  "eɪ": ["day", "name", "play"],
  "aɪ": ["my", "time", "find"],
  "ɔɪ": ["boy", "noise", "coin"],
  "aʊ": ["now", "house", "down"],
  "oʊ": ["go", "home", "no"],
  p: ["pea", "pen", "cup"],
  b: ["bee", "bed", "cab"],
  t: ["tea", "top", "cat"],
  d: ["deed", "dog", "red"],
  k: ["key", "cat", "book"],
  g: ["go", "good", "bag"],
  f: ["fee", "fan", "leaf"],
  v: ["vee", "very", "love"],
  "θ": ["think", "thick", "mouth"],
  "ð": ["this", "that", "mother"],
  s: ["see", "sun", "bus"],
  z: ["zoo", "zero", "nose"],
  "ʃ": ["she", "ship", "fish"],
  "ʒ": ["vision", "measure", "usual"],
  h: ["hay", "hat", "house"],
  "tʃ": ["cheese", "chair", "watch"],
  "dʒ": ["jam", "job", "bridge"],
  m: ["me", "man", "come"],
  n: ["no", "sun", "ten"],
  "ŋ": ["sing", "long", "thing"],
  l: ["lee", "look", "ball"],
  "ɹ": ["red", "run", "rain"],
  w: ["we", "water", "away"],
  j: ["yes", "you", "music"],
};

/** The words offered under Selected: a few contexts to hear and say the same sound. */
export function drillsFor(p: LearnPhoneme): string[] {
  return DRILLS[p.ipa] ?? [p.example];
}

/** The calibrated posture for a bare vowel IPA, blended across the body's weights. */
export function vowelPostureFor(ipa: string, body: BodyMix): Partial<HumanArtic> | null {
  const parts = bodyWeights(body).filter(([, w]) => w > 0);
  const out: Partial<HumanArtic> = {};
  let any = false;
  for (const k of ARTIC_KEYS) {
    let acc = 0;
    let ws = 0;
    for (const [name, w] of parts) {
      const val = VOWEL_TARGETS[name]?.[ipa]?.artic[k];
      if (val !== undefined) {
        acc += w * val;
        ws += w;
      }
    }
    if (ws > 0) {
      out[k] = acc / ws;
      any = true;
    }
  }
  return any ? out : null;
}

/** The calibrated vowel posture (diphthongs use their held part). */
export function vowelPosture(p: LearnPhoneme, body: BodyMix): Partial<HumanArtic> | null {
  return vowelPostureFor(p.target ?? p.ipa, body);
}

/** The posture for any IPA from a word's plan: a vowel when the table has it, else a consonant. */
export function postureForIpa(ipa: string, body: BodyMix, rate = 0.6): { kind: "vowel" | "consonant"; partial: Partial<HumanArtic> | null } {
  const vowel = vowelPostureFor(ipa, body);
  if (vowel) return { kind: "vowel", partial: vowel };
  return { kind: "consonant", partial: consonantPosture(ipa, body, rate) };
}

/**
 * The consonant's target articulation: plan `ˈɑ C ɑ`, then blend every active gesture's target at
 * the consonant's midpoint by activation × strength — the same weighted mean the engine's
 * `GestureScore::blend` computes, so the consonant's constriction dominates the carrier vowel.
 */
export function consonantPosture(ipa: string, body: BodyMix, rate = 0.6): Partial<HumanArtic> | null {
  try {
    const segments = tokenizeIpa(`ˈɑ${ipa}ɑ`);
    const plan = planUtterance(segments, { body, t0: 0, rate, intonation: "flat" });
    const seg = findTargetSegment(plan.segments, ipa);
    if (!seg) return null;
    const t = (seg.t0 + seg.t1) / 2;
    const sum: Partial<Record<ArticKey, number>> = {};
    const wsum: Partial<Record<ArticKey, number>> = {};
    for (const g of plan.gestures) {
      const act = activation(g, t);
      if (act <= 0) continue;
      const w = act * (g.strength ?? 1);
      for (const k of ARTIC_KEYS) {
        const val = g.targets[k];
        if (val === undefined) continue;
        sum[k] = (sum[k] ?? 0) + w * val;
        wsum[k] = (wsum[k] ?? 0) + w;
      }
    }
    const out: Partial<HumanArtic> = {};
    for (const k of ARTIC_KEYS) if ((wsum[k] ?? 0) > 0) out[k] = sum[k]! / wsum[k]!;
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

/** Find the planned segment for the consonant (exact, then prefix-related, then the carrier middle). */
function findTargetSegment(segments: PlannedSegment[], ipa: string): PlannedSegment | null {
  return (
    segments.find((s) => s.ipa === ipa) ??
    segments.find((s) => s.ipa.startsWith(ipa) || ipa.startsWith(s.ipa)) ??
    (segments.length >= 2 ? segments[1] : null)
  );
}

/**
 * A complete articulation from a partial one: start from NEUTRAL with the resting tip, then overlay
 * the partial. Applying a full object (rather than a patch) clears any leftovers from the previous
 * sound (e.g. a nasal's lowered velum).
 */
export function fullPosture(partial: Partial<HumanArtic>): HumanArtic {
  const jaw = partial.jaw ?? NEUTRAL.jaw;
  const tbX = partial.tbX ?? NEUTRAL.tbX;
  const tbY = partial.tbY ?? NEUTRAL.tbY;
  const tip = restTip(jaw, tbX, tbY);
  return { ...NEUTRAL, ttX: tip.x, ttY: tip.y, ...partial };
}

/** The calibrated vowel's [F1, F2] formants, blended across the body's weights. */
export function vowelFormants(p: LearnPhoneme, body: BodyMix): number[] | null {
  const key = p.target ?? p.ipa;
  let f1 = 0;
  let f2 = 0;
  let ws = 0;
  for (const [name, w] of bodyWeights(body)) {
    if (w <= 0) continue;
    const f = VOWEL_TARGETS[name]?.[key]?.formants;
    if (f && f.length >= 2) {
      f1 += w * f[0];
      f2 += w * f[1];
      ws += w;
    }
  }
  return ws > 0 ? [f1 / ws, f2 / ws] : null;
}
