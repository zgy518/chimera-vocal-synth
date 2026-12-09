/**
 * The learner's practice history for Learn: one row per measured attempt, kept on this device in
 * localStorage. The report builds on it — counts, the weakest sounds, the latest attempts — and
 * the copyable text a teacher can read. Nothing leaves the browser.
 */

export interface Attempt {
  /** epoch ms */
  at: number;
  kind: "vowel" | "consonant" | "word";
  /** the sound measured (a word attempt stores its stressed vowel) */
  ipa: string;
  score: number;
  word?: string;
}

export interface SoundStat {
  ipa: string;
  kind: Attempt["kind"];
  best: number;
  last: number;
  count: number;
}

export interface Summary {
  total: number;
  /** distinct calendar days with an attempt */
  days: number;
  /** one entry per (kind, ipa), weakest best first */
  sounds: SoundStat[];
  weakest: SoundStat[];
  /** the latest attempts, newest first */
  recent: Attempt[];
}

const KEY = "chimera.learn.history";
const MAX = 200;

export function loadHistory(): Attempt[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a): a is Attempt => {
        if (!a || typeof a !== "object") return false;
        const x = a as Attempt;
        return (x.kind === "vowel" || x.kind === "consonant" || x.kind === "word") && typeof x.at === "number" && typeof x.ipa === "string" && typeof x.score === "number";
      })
      .slice(-MAX);
  } catch {
    return [];
  }
}

export function saveHistory(history: Attempt[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(KEY, JSON.stringify(history.slice(-MAX)));
  } catch {
    /* private mode or quota: the session still holds the list */
  }
}

/** Add an attempt (older than the cap fall off) and persist. */
export function appendAttempt(history: Attempt[], a: Omit<Attempt, "at"> & { at?: number }): Attempt[] {
  const next = [...history, { ...a, at: a.at ?? Date.now() }].slice(-MAX);
  saveHistory(next);
  return next;
}

export function summarise(history: Attempt[]): Summary {
  const bySound = new Map<string, SoundStat>();
  for (const a of history) {
    const key = `${a.kind}:${a.ipa}`;
    const s = bySound.get(key);
    if (!s) bySound.set(key, { ipa: a.ipa, kind: a.kind, best: a.score, last: a.score, count: 1 });
    else {
      s.best = Math.max(s.best, a.score);
      s.last = a.score;
      s.count++;
    }
  }
  const sounds = [...bySound.values()].sort((a, b) => a.best - b.best);
  const days = new Set(history.map((a) => new Date(a.at).toDateString())).size;
  return { total: history.length, days, sounds, weakest: sounds.slice(0, 3), recent: history.slice(-10).reverse() };
}

/** The report a learner can copy or a teacher can read; `t` keeps it in the UI's language. */
export function reportText(history: Attempt[], t: (en: string, zh: string) => string): string {
  const s = summarise(history);
  const lines = [t("Pronunciation practice report", "发音练习报告"), new Date().toLocaleDateString()];
  if (!s.total) {
    lines.push(t("No attempts yet.", "还没有练习记录。"));
    return lines.join("\n");
  }
  lines.push(`${t("Attempts", "练习次数")}: ${s.total} · ${t("Days", "练习天数")}: ${s.days} · ${t("Sounds", "练过的音")}: ${s.sounds.length}`);
  if (s.weakest.length) lines.push(`${t("Weakest", "最弱")}: ${s.weakest.map((w) => `${w.ipa} ${w.best}`).join(" · ")}`);
  lines.push(`${t("Recent", "最近")}:`);
  for (const a of s.recent) {
    const kind = a.kind === "word" ? `${t("word", "单词")} ${a.word ?? ""}` : a.kind === "consonant" ? t("consonant", "辅音") : t("vowel", "元音");
    lines.push(`${new Date(a.at).toLocaleString()} · ${kind} /${a.ipa}/ ${a.score}`);
  }
  lines.push(t("Made with the pronunciation lab on a simulated vocal tract.", "由模拟声道发音实验室生成。"));
  return lines.join("\n");
}
