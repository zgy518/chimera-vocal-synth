/**
 * The Learn report's history: grouping, the weakest list, and the copyable text. Timestamps are
 * fixed so the summary is deterministic; the report's exact locale strings are not asserted.
 */
import { describe, expect, test } from "bun:test";
import { appendAttempt, reportText, summarise, type Attempt } from "../src/ui/learnHistory.ts";

const at = (day: number) => 1_700_000_000_000 + day * 86_400_000;

const history: Attempt[] = [
  { at: at(0), kind: "vowel", ipa: "i", score: 80 },
  { at: at(0), kind: "vowel", ipa: "i", score: 90 },
  { at: at(1), kind: "consonant", ipa: "θ", score: 60 },
  { at: at(1), kind: "word", ipa: "i", score: 70, word: "see" },
];

const zh = (_en: string, z: string) => z;
const en = (e: string, _zh: string) => e;

describe("practice history", () => {
  test("groups by sound and kind, keeping best, last and count", () => {
    const s = summarise(history);
    expect(s.total).toBe(4);
    expect(s.days).toBe(2);
    expect(s.sounds).toHaveLength(3);
    const vowel = s.sounds.find((x) => x.kind === "vowel" && x.ipa === "i")!;
    expect(vowel.best).toBe(90);
    expect(vowel.last).toBe(90);
    expect(vowel.count).toBe(2);
  });

  test("weakest first; a word attempt is its own sound", () => {
    const s = summarise(history);
    expect(s.weakest.map((w) => `${w.kind}:${w.ipa}`)).toEqual(["consonant:θ", "word:i", "vowel:i"]);
    expect(s.recent[0].word).toBe("see");
    expect(s.recent).toHaveLength(4);
  });

  test("the appended list caps at 200 and stays in order", () => {
    let h: Attempt[] = [];
    for (let i = 0; i < 205; i++) h = appendAttempt(h, { kind: "vowel", ipa: "i", score: i % 100, at: at(i) });
    expect(h).toHaveLength(200);
    expect(h[0].score).toBe(5);
    expect(h[h.length - 1].score).toBe(4);
  });

  test("the report text carries the totals, the weakest and the recent attempts in either language", () => {
    const zhText = reportText(history, zh);
    expect(zhText).toContain("练习次数: 4");
    expect(zhText).toContain("最弱: θ 60");
    expect(zhText).toContain("单词 see");
    const enText = reportText(history, en);
    expect(enText).toContain("Attempts: 4");
    expect(enText).toContain("Weakest: θ 60");
    expect(enText).toContain("word see");
  });

  test("no attempts still makes a readable report", () => {
    expect(reportText([], zh)).toContain("还没有练习记录");
  });
});
