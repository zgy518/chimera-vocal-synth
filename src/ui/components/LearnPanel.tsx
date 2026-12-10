import { useEffect, useRef, useState } from "react";
import { useStore } from "../store.ts";
import { g2p, speakPhrases, stopSpeaking, speakingNow, soundingIpa } from "../speech.ts";
import { tokenizeIpa, type BodyMix, type PlannedSegment } from "../../wasm/engine.ts";
import { CONSONANTS_LEARN, VOWELS_LEARN, consonantPosture, drillsFor, fullPosture, postureForIpa, ukIpa, vowelFormants, vowelPosture, type LearnPhoneme } from "../phonemes.ts";
import { analyze, analyzeConsonant, diagnoseConsonant, playClip, recordClip, scoreVowel, scoreWordVowel, stopClip, type ConsonantDiagnosis, type Measurement, type WordVowelResult } from "../../audio/pronunciation.ts";
import { sameBody } from "../body.ts";
import { ActionBar, PrimaryButton } from "./ActionBar.tsx";
import { Slider } from "./Controls.tsx";
import { Chip, Screen } from "./Screen.tsx";
import { useT } from "../i18n.ts";
import { appendAttempt, loadHistory, reportText, saveHistory, summarise, type Attempt } from "../learnHistory.ts";
import { grantMicConsent, hasMicConsent } from "../consent.ts";

const BEST_KEY = "chimera.learn.best";
function loadBest(): Record<string, number> {
  try {
    return typeof localStorage !== "undefined" ? (JSON.parse(localStorage.getItem(BEST_KEY) ?? "{}") as Record<string, number>) : {};
  } catch {
    return {};
  }
}
function saveBest(m: Record<string, number>): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(BEST_KEY, JSON.stringify(m));
  } catch {
    /* private mode or quota: no persistence */
  }
}

/** Whether a sample is sounding, polled each frame (re-renders only when it changes). */
function useSpeaking(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      setOn(speakingNow());
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return on;
}

function PhonemeGrid(props: { list: LearnPhoneme[]; selected: LearnPhoneme; now: string | null; onPick: (p: LearnPhoneme) => void }) {
  return (
    <div className="phoneme-grid">
      {props.list.map((p) => (
        <Chip
          key={p.ipa}
          className={`phoneme-chip${props.now && p.sounds.includes(props.now) ? " now" : ""}`}
          on={props.selected === p}
          onClick={() => props.onPick(p)}
          title={p.example}
        >
          {p.ipa}
        </Chip>
      ))}
    </div>
  );
}

/** "F1 320 · F2 2400 Hz", with the target in brackets when there is one. */
function formantLine(m: { formants: number[] }, target: number[] | null, t: (en: string, zh: string) => string): string {
  const f1 = Math.round(m.formants[0]);
  const f2 = Math.round(m.formants[1]);
  return target
    ? `F1 ${f1} · F2 ${f2} Hz (${t("target", "目标")} ${Math.round(target[0])} · ${Math.round(target[1])})`
    : `F1 ${f1} · F2 ${f2} Hz`;
}

const scoreClass = (score: number): string => (score >= 80 ? "" : score >= 50 ? "ok" : "low");
const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** The Learn vowel whose sound this planned segment is (a diphthong's first part matches its card). */
function vowelForIpa(ipa: string): LearnPhoneme | null {
  return VOWELS_LEARN.find((p) => p.ipa === ipa) ?? VOWELS_LEARN.find((p) => p.sounds.includes(ipa)) ?? null;
}

/** The learner's vowel against the target on the F1–F2 plane (front and high towards the top-left). */
function FormantPlot({ target, actual }: { target: number[]; actual: number[] }) {
  const tr = useT();
  const W = 200;
  const H = 130;
  const pad = 10;
  // F2 (front–back) runs right→left; F1 (close–open) runs top→bottom
  const px = (f2: number) => pad + (1 - clamp01((f2 - 800) / 1800)) * (W - 2 * pad);
  const py = (f1: number) => pad + clamp01((f1 - 200) / 800) * (H - 2 * pad);
  const tx = px(target[1]);
  const ty = py(target[0]);
  const ax = px(actual[1]);
  const ay = py(actual[0]);
  return (
    <svg className="formant-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Your vowel against the target on the F1–F2 plane", "你的元音与目标在 F1–F2 平面上的对比")}>
      <rect x={pad} y={pad} width={W - 2 * pad} height={H - 2 * pad} fill="none" stroke="var(--frame)" strokeWidth={1} />
      <line x1={tx} y1={ty} x2={ax} y2={ay} stroke="var(--blue-mid)" strokeWidth={1} strokeDasharray="3 3" />
      <circle cx={tx} cy={ty} r={5} fill="none" stroke="var(--green)" strokeWidth={1.5} />
      <circle cx={ax} cy={ay} r={4.5} fill="#e8b04b" />
    </svg>
  );
}

/** The line under the score: the measured formants or friction, or why there's no score yet. */
function detailText(result: { score: number | null; measure: Measurement; consonant?: ConsonantDiagnosis | null }, kind: "vowel" | "consonant", target: number[] | null, t: (en: string, zh: string) => string): string {
  if (kind === "consonant") {
    const f = result.consonant?.features;
    if (f) return `${t("Centroid", "谱重心")} ${Math.round(f.centroidHz)} Hz · ${t("voiced", "浊音")} ${Math.round(f.voicedFraction * 100)}% · ${t("friction", "摩擦")} ${f.flatness.toFixed(2)}`;
    return result.measure.rms > 1e-6
      ? t("This consonant has no automatic diagnosis yet — compare the mouth and the playback.", "这个辅音暂时没有自动诊断，请对照左侧口型与回放。")
      : t("No sound detected — say it longer and louder.", "没检测到声音——再大声、拉长一点。");
  }
  if (result.score !== null) return formantLine(result.measure, target, t);
  return result.measure.voiced
    ? t("Couldn't measure the vowel's formants — hold a steady vowel a little longer.", "没测到元音的共振峰——把元音拉长、稳住再录一次。")
    : t("No voiced sound detected — say it longer and louder.", "没检测到浊音——再大声、拉长一点。");
}

interface DrillState {
  target: LearnPhoneme;
  words: string[];
  index: number;
  scores: (number | null)[];
  phase: "listen" | "ready" | "recording" | "done";
  segs: PlannedSegment[] | null;
  /** a vowel that is the word's stressed vowel can be graded from the whole word */
  useWord: boolean;
}

/** A 30-second drill: three words, listen then one recording each, with a score summary. */
function DrillView({ drill, t, onRecord, onExit, onAgain }: { drill: DrillState; t: (en: string, zh: string) => string; onRecord: () => void; onExit: () => void; onAgain: () => void }) {
  const scores = drill.scores.filter((s): s is number => s !== null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const best = scores.length ? Math.max(...scores) : null;
  const done = drill.phase === "done";
  return (
    <div className="learn-hint learn-drill-panel">
      <div className="learn-head">
        <span className="learn-ipa" lang="en">{drill.target.ipa}</span>
        <span className="learn-example">{t("30-second drill", "30 秒微练习")}</span>
        <span className="learn-best">{done ? t("done", "完成") : `${drill.index + 1} / ${drill.words.length}`}</span>
      </div>
      <div className="drill-words">
        {drill.words.map((w, i) => (
          <span key={w} className={`drill-word${i === drill.index && !done ? " now" : ""}`}>
            {w}
          </span>
        ))}
      </div>
      {done ? (
        <div className="learn-score">
          {avg !== null && (
            <span className={`score-num ${scoreClass(avg)}`}>
              {avg}
              <span className="score-max">/100</span>
            </span>
          )}
          <span className="score-detail">
            {t("average", "平均")} {avg ?? "—"} · {t("best", "最好")} {best ?? "—"}
          </span>
        </div>
      ) : (
        <>
          <p className="learn-zh">
            {drill.phase === "listen"
              ? t("Listen to the model; the record button enables when it finishes.", "先听标准音，播完后录音按钮可用。")
              : drill.useWord
                ? t("Say the whole word; its stressed vowel is scored.", "读整个词，评重读元音。")
                : t("Say just this sound and record; the word is context.", "单独念这个音并录音；单词只作语境。")}
          </p>
          <div className="learn-rec">
            <Chip toggle={false} disabled={drill.phase !== "ready"} onClick={onRecord}>
              {drill.phase === "recording" ? t("Recording…", "录音中…") : drill.useWord ? t("Record word", "录这个词") : t("Record sound", "录这个音")}
            </Chip>
            <Chip toggle={false} disabled={drill.phase === "recording"} onClick={onExit}>
              {t("Exit", "退出")}
            </Chip>
          </div>
        </>
      )}
      <div className="drill-scores">
        {drill.scores.map((s, i) => {
          const cls = s !== null ? scoreClass(s) : "";
          return (
            <span key={i} className={`report-score${cls ? ` ${cls}` : ""}`}>
              {s ?? "—"}
            </span>
          );
        })}
      </div>
      {done && (
        <div className="learn-rec">
          <Chip toggle={false} onClick={onAgain}>
            {t("Again", "再练一次")}
          </Chip>
          <Chip toggle={false} onClick={onExit}>
            {t("Done", "完成")}
          </Chip>
        </div>
      )}
      <p className="learn-note">{t("Three words, one recording each; every scored attempt joins the history.", "三个词各录一次；每次有效测量都会进入历史。")}</p>
    </div>
  );
}

/** The practice report: counts, the weakest sounds, recent attempts and a copyable text. */
function ReportView({ history, t, onClear, onDrill }: { history: Attempt[]; t: (en: string, zh: string) => string; onClear: () => void; onDrill: (kind: Attempt["kind"], ipa: string) => void }) {
  const [copied, setCopied] = useState(false);
  const s = summarise(history);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reportText(history, t));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the text can still be read and selected */
    }
  };
  if (!s.total) {
    return (
      <div className="learn-hint learn-report">
        <p className="learn-empty">{t("No attempts yet — record a sound or a word and it will appear here.", "还没有记录——录一个音或一个词，就会出现在这里。")}</p>
        <p className="learn-note">{t("Practice history stays on this device.", "练习记录只保存在本机。")}</p>
      </div>
    );
  }
  const kindLabel = (a: Attempt) => (a.kind === "word" ? `${t("word", "单词")} ${a.word ?? ""}` : a.kind === "consonant" ? t("consonant", "辅音") : t("vowel", "元音"));
  return (
    <div className="learn-hint learn-report">
      <div className="report-stats">
        <span>
          {t("Attempts", "练习次数")} {s.total}
        </span>
        <span>
          {t("Days", "练习天数")} {s.days}
        </span>
        <span>
          {t("Sounds", "练过的音")} {s.sounds.length}
        </span>
      </div>
      <div className="report-section">
        <span className="learn-drills-label">{t("Weakest", "最弱")}</span>
        {s.weakest.map((w) => (
          <button key={`${w.kind}:${w.ipa}`} type="button" className="report-weak" onClick={() => onDrill(w.kind, w.ipa)} title={t("Practise this sound", "练这个音")}>
            /{w.ipa}/ {w.best}
          </button>
        ))}
      </div>
      <div className="learn-drills-label">{t("Recent", "最近")}</div>
      <div className="report-list">
        {s.recent.map((a, i) => {
          const cls = scoreClass(a.score);
          return (
            <div key={`${a.at}-${i}`} className="report-row">
              <span className="report-when">{new Date(a.at).toLocaleString()}</span>
              <span className="report-sound">
                {kindLabel(a)} /{a.ipa}/
              </span>
              <span className={`report-score${cls ? ` ${cls}` : ""}`}>{a.score}</span>
            </div>
          );
        })}
      </div>
      <div className="learn-report-actions">
        <Chip toggle={false} onClick={() => void copy()}>
          {copied ? t("Copied", "已复制") : t("Copy report", "复制报告")}
        </Chip>
        <Chip toggle={false} onClick={onClear}>
          {t("Clear history", "清空记录")}
        </Chip>
      </div>
      <p className="learn-note">{t("Practice history stays on this device.", "练习记录只保存在本机。")}</p>
    </div>
  );
}

/**
 * Learn mode's right column: pick an English phoneme to see the tongue, lips and jaw take its
 * posture on the head, and hear it slowly (the head above is driven by the engine, so the movement
 * matches the sound). The organs are named on the canvas; the Chinese hint stays here in the DOM.
 */
export function LearnRight() {
  const t = useT();
  const body = useStore((s) => s.body);
  const [rate, setRate] = useState(0.6);
  const [selected, setSelected] = useState<LearnPhoneme>(VOWELS_LEARN[0]);
  const [now, setNow] = useState<string | null>(null);
  const speaking = useSpeaking();
  const [recState, setRecState] = useState<"idle" | "recording" | "analyzing">("idle");
  const [clip, setClip] = useState<AudioBuffer | null>(null);
  const [result, setResult] = useState<{ score: number | null; measure: Measurement; ipa: string; kind: "vowel" | "consonant"; targetFormants: number[] | null; consonant?: ConsonantDiagnosis | null } | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [word, setWord] = useState("think");
  const [wordSegs, setWordSegs] = useState<PlannedSegment[]>([]);
  const [wordRec, setWordRec] = useState<"idle" | "recording" | "analyzing">("idle");
  const [wordCheck, setWordCheck] = useState<{ result: WordVowelResult; target: number[] | null; index: number } | null>(null);
  const [wordClip, setWordClip] = useState<AudioBuffer | null>(null);
  const [wordError, setWordError] = useState<string | null>(null);
  const [best, setBest] = useState<Record<string, number>>(loadBest);
  const [history, setHistory] = useState<Attempt[]>(loadHistory);
  const historyRef = useRef(history);
  historyRef.current = history;
  const [panel, setPanel] = useState<"selected" | "report">("selected");
  const [drill, setDrill] = useState<DrillState | null>(null);
  const drillRef = useRef<DrillState | null>(null);
  drillRef.current = drill;
  const [consentOpen, setConsentOpen] = useState(false);
  const consentResolve = useRef<((ok: boolean) => void) | null>(null);
  const busy = recState !== "idle" || wordRec !== "idle" || comparing;

  const askMicConsent = (): Promise<boolean> => {
    if (hasMicConsent()) return Promise.resolve(true);
    return new Promise((resolve) => {
      consentResolve.current = resolve;
      setConsentOpen(true);
    });
  };
  const answerConsent = (ok: boolean) => {
    if (ok) grantMicConsent();
    setConsentOpen(false);
    const resolve = consentResolve.current;
    consentResolve.current = null;
    resolve?.(ok);
  };

  const addAttempt = (a: { kind: Attempt["kind"]; ipa: string; score: number; word?: string }) => {
    const next = appendAttempt(historyRef.current, a);
    historyRef.current = next;
    setHistory(next);
  };
  const clearHistory = () => {
    if (!window.confirm(t("Clear all practice history?", "清空全部练习记录？"))) return;
    historyRef.current = [];
    setHistory([]);
    saveHistory([]);
  };

  // show the chosen sound's posture at once; tipFree=false so an explicit tongue-tip target is drawn
  const applyPosture = (p: LearnPhoneme, b: BodyMix, r: number) => {
    const partial = p.kind === "vowel" ? vowelPosture(p, b) : consonantPosture(p.ipa, b, r);
    if (partial) useStore.getState().setArtic(fullPosture(partial), false);
  };

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  /** a clip is being captured: no synth or playback may sound and be recorded by the mic */
  const recordingRef = useRef(false);

  // the target posture follows the body: its calibration changes when male/female/child does
  useEffect(() => {
    applyPosture(selectedRef.current, body, rateRef.current);
    // a score was measured against the old body's target: it no longer applies
    setResult(null);
    setClip(null);
    setWordCheck(null);
    setWordClip(null);
    setDrill(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);

  // highlight the phoneme sounding now (plan segments), as the consonant chart does in Speak
  useEffect(() => {
    const id = setInterval(() => setNow(soundingIpa()), 60);
    return () => clearInterval(id);
  }, []);

  /** Say a sound in its carrier, without touching the score or the clip (compare reuses it). */
  const speakSound = async (p: LearnPhoneme, ipa = p.ipa) => {
    const st = useStore.getState();
    applyPosture(p, st.body, rateRef.current);
    await st.start();
    const s = useStore.getState();
    // the audio may have started after the user left Learn: don't speak into another mode
    if (!s.started || s.mode !== "learn" || recordingRef.current) return;
    const text = p.kind === "vowel" ? `ˈ${ipa}` : `ˈɑ${ipa}ɑ`;
    speakPhrases([{ segments: tokenizeIpa(text), intonation: "flat" }], { body: s.body, rate: rateRef.current, f0: s.source.f0 });
  };

  const say = (p: LearnPhoneme) => {
    if (recordingRef.current || comparing) return;
    setSelected(p);
    setResult(null); // the old score belonged to the old selection
    setClip(null);
    void speakSound(p);
  };

  const sayRef = useRef(say);
  sayRef.current = say;
  const press = () => {
    if (recordingRef.current || comparing) return;
    if (speakingNow()) return stopSpeaking();
    sayRef.current(selectedRef.current);
  };

  // record the learner saying the selected sound, then measure it (vowels scored against the target)
  const record = async (targetOverride?: LearnPhoneme): Promise<number | null> => {
    if (recState !== "idle" || recordingRef.current) return null;
    if (!(await askMicConsent())) return null;
    // another attempt may have started while the consent dialog was open
    if (recordingRef.current) return null;
    recordingRef.current = true;
    setRecError(null);
    setResult(null);
    setRecState("recording");
    stopSpeaking();
    stopClip(); // a clip already playing would be picked up by the mic
    // capture the phoneme and the body it is calibrated for now, so the score is measured and shown
    // against the same target even if the selection or body changes while the clip records
    const target = targetOverride ?? selectedRef.current;
    const targetBody = useStore.getState().body;
    let out: number | null = null;
    try {
      const buffer = await recordClip(2500);
      setClip(buffer);
      setRecState("analyzing");
      const measure = analyze(buffer);
      const tf = target.kind === "vowel" ? vowelFormants(target, targetBody) : null;
      // a consonant gets the friction/voicing read (stops and a few others have no profile yet)
      const cf = target.kind === "consonant" ? analyzeConsonant(buffer) : null;
      const diag = cf ? diagnoseConsonant(target.ipa, cf) : null;
      const measurable = !!tf && measure.formants[0] > 0 && measure.formants[1] > 0;
      const score = tf ? (measurable ? scoreVowel(tf, measure.formants) : null) : diag ? diag.score : null;
      out = score;
      setResult({ score, measure, ipa: target.ipa, kind: target.kind, targetFormants: tf, consonant: diag });
      if (score !== null) addAttempt({ kind: target.kind, ipa: target.ipa, score });
      if (score !== null && target.kind === "vowel") {
        setBest((prev) => {
          if ((prev[target.ipa] ?? -1) >= score) return prev;
          const next = { ...prev, [target.ipa]: score };
          saveBest(next);
          return next;
        });
      }
    } catch (e) {
      setRecError(e instanceof Error ? e.message : String(e));
    } finally {
      recordingRef.current = false;
      setRecState("idle");
    }
    return out;
  };
  // record the whole word once; score its stressed vowel against the phoneme's calibrated target
  const recordWord = async (textOverride?: string, segsOverride?: PlannedSegment[]): Promise<number | null> => {
    if (recordingRef.current || recState !== "idle" || wordRec !== "idle" || comparing) return null;
    if (!(await askMicConsent())) return null;
    if (recordingRef.current) return null;
    const segs = segsOverride ?? wordSegs;
    if (!segs.length) return null;
    const targetBody = useStore.getState().body;
    const text = (textOverride ?? word).trim();
    const plan = { t0: segs[0].t0, t1: segs[segs.length - 1].t1 };
    const candidates = segs
      .map((s, i) => ({ s, i, p: vowelForIpa(s.ipa) }))
      .filter((x): x is { s: PlannedSegment; i: number; p: LearnPhoneme } => !!x.p && !!vowelFormants(x.p, targetBody));
    if (!candidates.length) {
      setWordError(t("This word has no vowel with a measured target.", "这个词里没有可测的元音。"));
      return null;
    }
    // primary stress, then secondary, then the first vowel (single-syllable words land here)
    const chosen = candidates.find((x) => x.s.stress === 1) ?? candidates.find((x) => x.s.stress === 2) ?? candidates[0];
    const target = vowelFormants(chosen.p, targetBody);
    recordingRef.current = true;
    setWordRec("recording");
    setWordError(null);
    setWordCheck(null);
    setWordClip(null);
    stopSpeaking();
    stopClip();
    try {
      const buffer = await recordClip(3000);
      // the user may have left Learn or changed the voice while the clip recorded
      const s = useStore.getState();
      if (s.mode !== "learn" || !sameBody(s.body, targetBody)) return null;
      setWordClip(buffer);
      setWordRec("analyzing");
      const result = scoreWordVowel(buffer, chosen.s, plan, target);
      setWordCheck({ result, target, index: chosen.i });
      if (result.score !== null) addAttempt({ kind: "word", ipa: result.ipa, score: result.score, word: text });
      return result.score;
    } catch (e) {
      setWordError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      recordingRef.current = false;
      setWordRec("idle");
    }
  };

  // play the model sound, then the learner's clip, back to back: the A/B of a tool, not a course
  const compare = async () => {
    if (!clip || recordingRef.current || comparing) return;
    setComparing(true);
    try {
      stopSpeaking();
      stopClip();
      await speakSound(selectedRef.current);
      // let the model start, then wait it out before the learner's voice
      await new Promise((r) => setTimeout(r, 150));
      for (let i = 0; i < 120 && speakingNow(); i++) await new Promise((r) => setTimeout(r, 50));
      const s = useStore.getState();
      if (s.mode === "learn" && !recordingRef.current) playClip(clip);
    } finally {
      setComparing(false);
    }
  };
  // best score is per phoneme (aɪ and aʊ are different sounds even though both score against "a")
  const bestScore = selected.kind === "vowel" ? best[selected.ipa] : undefined;
  // the attempted vowel with the lowest best score, for the "Weakest" button
  const weakest = (() => {
    let w: LearnPhoneme | undefined;
    let lo = Infinity;
    for (const p of VOWELS_LEARN) {
      const s = best[p.ipa];
      if (s !== undefined && s < lo) {
        lo = s;
        w = p;
      }
    }
    return w;
  })();

  /** Plan and say a word, show its strip, and return the segments (the drill cues words with it). */
  const planAndSay = async (text: string): Promise<PlannedSegment[] | null> => {
    stopSpeaking();
    try {
      const st = useStore.getState();
      await st.start();
      if (!useStore.getState().started) return null;
      try {
        await g2p.load();
      } catch {
        // the dictionary is unavailable: the letter-to-sound rules still work
      }
      // the load may have finished after the user left Learn or began recording: check before speaking
      const s = useStore.getState();
      if (!s.started || s.mode !== "learn" || recordingRef.current) return null;
      const phrases = g2p.toPhrases(text);
      if (!phrases.length) return null;
      const segs = speakPhrases(phrases, { body: s.body, rate: rateRef.current, f0: s.source.f0 }).plan.segments;
      setWord(text);
      setWordSegs(segs);
      setWordCheck(null);
      setWordClip(null);
      setWordError(null);
      return segs;
    } catch (e) {
      setRecError(e instanceof Error ? e.message : String(e));
      return null;
    }
  };
  // say a whole word, then show its phonemes (the strip highlights the one sounding now)
  const sayWord = async (text = word) => {
    if (recordingRef.current) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    await planAndSay(trimmed);
  };
  // a drill word: put it in the box, say it, then its strip invites a sound-by-sound practice
  const loadDrill = (w: string) => {
    if (recordingRef.current) return;
    setWord(w);
    setWordCheck(null);
    setWordClip(null);
    setWordError(null);
    void sayWord(w);
  };
  // click a phoneme in the strip: take its posture and say it
  const sayIpa = (ipa: string) => {
    if (recordingRef.current) return;
    const st = useStore.getState();
    const { kind, partial } = postureForIpa(ipa, st.body, rateRef.current);
    if (partial) st.setArtic(fullPosture(partial), false);
    // the word's sound becomes the practice target, so any word can be drilled sound by sound
    const match = [...VOWELS_LEARN, ...CONSONANTS_LEARN].find((p) => p.ipa === ipa || p.sounds.includes(ipa));
    if (match) setSelected(match);
    setResult(null);
    setClip(null);
    void st.start().then(() => {
      const s = useStore.getState();
      if (!s.started || s.mode !== "learn" || recordingRef.current) return;
      const carrier = kind === "vowel" ? `ˈ${ipa}` : `ˈɑ${ipa}ɑ`;
      speakPhrases([{ segments: tokenizeIpa(carrier), intonation: "flat" }], { body: s.body, rate: rateRef.current, f0: s.source.f0 });
    });
  };

  // ---- 30-second drill: three words, listen then one recording each
  const cueDrill = async (start: DrillState, index: number) => {
    const segs = await planAndSay(start.words[index]);
    const cur = drillRef.current;
    if (!cur || cur.target !== start.target || cur.words !== start.words || useStore.getState().mode !== "learn") return;
    const stressed = segs?.find((s) => s.stress === 1 && vowelForIpa(s.ipa)) ?? segs?.find((s) => vowelForIpa(s.ipa));
    const target = start.target;
    const useWord = target.kind === "vowel" && !!stressed && (stressed.ipa === target.ipa || target.sounds.includes(stressed.ipa)) && !!vowelFormants(target, useStore.getState().body);
    const listening: DrillState = { ...cur, index, segs, phase: "listen", useWord };
    setDrill(listening);
    drillRef.current = listening;
    // let the model start, then wait it out before the record button enables
    await new Promise((r) => setTimeout(r, 200));
    for (let i = 0; i < 120 && speakingNow(); i++) await new Promise((r) => setTimeout(r, 50));
    const after = drillRef.current;
    if (!after || after !== listening || after.index !== index) return;
    const ready: DrillState = { ...after, phase: "ready" };
    setDrill(ready);
    drillRef.current = ready;
  };

  const startDrill = (p: LearnPhoneme) => {
    if (busy) return;
    const words = drillsFor(p).slice(0, 3);
    if (!words.length) return;
    applyPosture(p, useStore.getState().body, rateRef.current);
    setSelected(p);
    setPanel("selected");
    const d: DrillState = { target: p, words, index: 0, scores: [], phase: "listen", segs: null, useWord: false };
    setDrill(d);
    drillRef.current = d;
    void cueDrill(d, 0);
  };

  const drillRecord = async () => {
    const d = drillRef.current;
    if (!d || d.phase !== "ready" || busy) return;
    const recording: DrillState = { ...d, phase: "recording" };
    setDrill(recording);
    drillRef.current = recording;
    applyPosture(d.target, useStore.getState().body, rateRef.current);
    const score = d.useWord && d.segs ? await recordWord(d.words[d.index], d.segs) : await record(d.target);
    const cur = drillRef.current;
    if (!cur) return;
    const scores = [...cur.scores, score];
    if (cur.index + 1 < cur.words.length) {
      const next: DrillState = { ...cur, index: cur.index + 1, scores, phase: "listen", segs: null, useWord: false };
      setDrill(next);
      drillRef.current = next;
      void cueDrill(next, next.index);
    } else {
      const done: DrillState = { ...cur, scores, phase: "done" };
      setDrill(done);
      drillRef.current = done;
    }
  };

  const stopDrill = () => {
    stopSpeaking();
    setDrill(null);
    drillRef.current = null;
  };

  const targetFromHistory = (kind: Attempt["kind"], ipa: string): LearnPhoneme | null => {
    if (kind === "consonant") return CONSONANTS_LEARN.find((p) => p.ipa === ipa) ?? null;
    return VOWELS_LEARN.find((p) => p.ipa === ipa) ?? VOWELS_LEARN.find((p) => p.sounds.includes(ipa)) ?? null;
  };
  const drillFromHistory = (kind: Attempt["kind"], ipa: string) => {
    const p = targetFromHistory(kind, ipa);
    if (p) startDrill(p);
  };

  return (
    <div className="right right-learn">
      <ActionBar label={t("Learn", "学习")} onSpace={press}>
        <PrimaryButton label={t("Say it", "念一遍")} stopLabel={t("Stop", "停止")} startingLabel={t("Starting…", "启动中…")} playing={speaking} onClick={press} />
        <div className="act-slider">
          <Slider label={t("Speed", "速度")} value={rate} min={0.5} max={1.2} onChange={setRate} format={(v) => `${v.toFixed(2)}×`} />
        </div>
      </ActionBar>
      <Screen className="s-learn-vowels" title={t("Vowels", "元音")}>
        <PhonemeGrid list={VOWELS_LEARN} selected={selected} now={selected.kind === "vowel" ? now : null} onPick={say} />
      </Screen>
      <Screen className="s-learn-cons" title={t("Consonants", "辅音")}>
        <PhonemeGrid list={CONSONANTS_LEARN} selected={selected} now={selected.kind === "consonant" ? now : null} onPick={say} />
      </Screen>
      <Screen className="s-learn-word" title={t("Word practice", "查词练习")}>
        <div className="learn-word">
          <input
            value={word}
            onChange={(e) => {
              setWord(e.target.value);
              setWordCheck(null);
              setWordClip(null);
              setWordError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void sayWord();
              e.stopPropagation();
            }}
            disabled={busy}
            placeholder={t("type a word or phrase", "输入单词或短语")}
            aria-label={t("Word or phrase to say", "要朗读的单词或短语")}
          />
          <Chip toggle={false} disabled={busy} onClick={() => void sayWord()}>
            {t("Say", "朗读")}
          </Chip>
          <Chip toggle={false} disabled={!wordSegs.length || busy} onClick={() => void recordWord()}>
            {wordRec === "recording" ? t("Recording…", "录音中…") : wordRec === "analyzing" ? t("Analysing…", "分析中…") : t("Test word", "测整词")}
          </Chip>
        </div>
        {wordSegs.length > 0 && (
          <>
            <div className="word-strip">
              {wordSegs.map((seg, i) => (
                <button key={i} className={`word-seg${seg.ipa === now ? " now" : ""}${wordCheck && i === wordCheck.index ? " scored" : ""}`} onClick={() => sayIpa(seg.ipa)} title={t("Practise this sound", "练这个音")}>
                  {seg.ipa}
                </button>
              ))}
            </div>
            <p className="learn-word-hint">{t("Click a sound to make it the practice target: listen, then record just that sound.", "点一个音素把它设为练习目标：先听标准音，再只念这个音并录音。")}</p>
            {wordCheck && (
              <div className="learn-word-score">
                {wordCheck.result.score !== null && (
                  <span className={`score-num ${scoreClass(wordCheck.result.score)}`}>
                    {wordCheck.result.score}
                    <span className="score-max">/100</span>
                  </span>
                )}
                <span className="score-detail">
                  {t("stressed vowel", "重读元音")} /{wordCheck.result.ipa}/{" "}
                  {wordCheck.result.score !== null ? formantLine(wordCheck.result, wordCheck.target, t) : t("No clear vowel found — say the word once, clearly.", "没测到清楚的元音——把词清楚地说一遍。")}
                </span>
                {wordClip && (
                  <Chip toggle={false} disabled={wordRec !== "idle"} onClick={() => playClip(wordClip)}>
                    {t("Play my word", "播放我的词")}
                  </Chip>
                )}
              </div>
            )}
            {wordCheck && <p className="learn-word-hint">{t("The whole-word check scores the stressed vowel only (experimental).", "整词录音只测重读元音，参考分（实验性）。")}</p>}
            {wordError && (
              <p className="learn-err" role="alert">
                {t("Recording failed: ", "录音失败：")}
                {wordError}
              </p>
            )}
          </>
        )}
      </Screen>
      <Screen className="s-learn-hint" title={t("Practice", "练习")}>
        <div className="learn-tabs">
          <Chip on={panel === "selected"} toggle={false} onClick={() => setPanel("selected")}>
            {t("Selected", "所选音")}
          </Chip>
          <Chip on={panel === "report"} toggle={false} onClick={() => setPanel("report")}>
            {t("Report", "报告")}
          </Chip>
        </div>
        {panel === "selected" ? (
          drill ? (
            <DrillView drill={drill} t={t} onRecord={() => void drillRecord()} onExit={stopDrill} onAgain={() => startDrill(drill.target)} />
          ) : (
            <div className="learn-hint">
          <div className="learn-head">
            <span className="learn-ipa" lang="en">{selected.ipa}</span>
            <span className="learn-example">{selected.example}</span>
            {bestScore !== undefined && <span className="learn-best">{t("best", "最高")} {bestScore}</span>}
          </div>
          <p className="learn-accent-note">
            {t("UK symbol", "英式符号")} /{ukIpa(selected)}/ · {t("audio: General American", "音频：通用美音")}
          </p>
          <p className="learn-zh" lang="zh-Hans">
            {selected.zh}
          </p>
          <div className="learn-drills">
            <span className="learn-drills-label">{t("Practise", "练习词")}</span>
            {drillsFor(selected).map((w) => (
              <Chip key={w} toggle={false} disabled={busy} onClick={() => loadDrill(w)}>
                {w}
              </Chip>
            ))}
            <Chip toggle={false} disabled={busy} onClick={() => startDrill(selected)}>
              {t("30s drill", "30 秒微练习")}
            </Chip>
          </div>
          <div className="learn-rec">
            <Chip on={recState === "recording"} toggle={false} onClick={() => void record()} disabled={busy}>
              {recState === "recording" ? t("Recording…", "录音中…") : recState === "analyzing" ? t("Analysing…", "分析中…") : t("Record", "录音")}
            </Chip>
            {clip && (
              <Chip toggle={false} disabled={busy} onClick={() => !recordingRef.current && playClip(clip)}>
                {t("Play mine", "播放我的")}
              </Chip>
            )}
            {clip && (
              <Chip toggle={false} disabled={busy} onClick={() => void compare()}>
                {comparing ? t("Comparing…", "对比中…") : t("Standard → mine", "标准→我的")}
              </Chip>
            )}
            {weakest && (
              <Chip toggle={false} disabled={busy} onClick={() => say(weakest)} title={t("Practice your weakest vowel", "练习你得分最低的元音")}>
                {t("Weakest", "最弱音")}
              </Chip>
            )}
          </div>
          {result && (
            <div className="learn-score">
              {result.score !== null && (
                <span className={`score-num ${scoreClass(result.score)}`}>
                  {result.score}
                  <span className="score-max">/100</span>
                </span>
              )}
              <span className="score-detail">{detailText(result, result.kind, result.targetFormants, t)}</span>
              {result.kind === "vowel" && result.score !== null && result.targetFormants && (
                <div className="learn-plot">
                  <FormantPlot target={result.targetFormants} actual={result.measure.formants} />
                  <span className="plot-legend">
                    <span>
                      <i className="dot target" /> {t("target", "目标")}
                    </span>
                    <span>
                      <i className="dot you" /> {t("you", "你")}
                    </span>
                  </span>
                </div>
              )}
              {result.kind === "consonant" && result.consonant && (
                <div className="learn-cons-diag">
                  {result.consonant.checks.map((c, i) => (
                    <span key={i} className={`cons-check${c.ok ? "" : " bad"}`}>
                      {t(c.label.en, c.label.zh)} {c.ok ? "✓" : "✗"}
                    </span>
                  ))}
                  {result.consonant.tips.map((tip, i) => (
                    <p key={i} className="learn-tip">
                      {t(tip.en, tip.zh)}
                    </p>
                  ))}
                  <span className="learn-note">{t("Heuristic check (experimental), not an exam score.", "启发式诊断（实验性），不是考试评分。")}</span>
                </div>
              )}
            </div>
          )}
          {recError && (
            <p className="learn-err" role="alert">
              {t("Recording failed: ", "录音失败：")}
              {recError}
            </p>
          )}
            </div>
          )
        ) : (
          <ReportView history={history} t={t} onClear={clearHistory} onDrill={drillFromHistory} />
        )}
      </Screen>
      {consentOpen && (
        <div className="mic-consent" data-layout="overlay" role="dialog" aria-modal="true" aria-labelledby="mic-consent-title">
          <div className="mic-consent-box">
            <h2 id="mic-consent-title">{t("Microphone and privacy", "麦克风与隐私")}</h2>
            <p>
              {t(
                "Recording is analysed on this device only. The audio is not saved or uploaded; only the measured scores join your local practice history. Continuing asks the browser for microphone permission.",
                "录音只在本机分析：不会保存音频，也不会上传；只有测量分数会进入本机的练习历史。继续会向浏览器请求麦克风权限。",
              )}
            </p>
            <p>{t("You can turn the microphone off again in your browser at any time.", "你可以随时在浏览器设置里关闭麦克风权限。")}</p>
            <div className="mic-consent-actions">
              <Chip toggle={false} onClick={() => answerConsent(true)}>
                {t("Allow and continue", "同意并继续")}
              </Chip>
              <Chip toggle={false} onClick={() => answerConsent(false)}>
                {t("Not now", "暂不录音")}
              </Chip>
              <a className="legal-link" href="/about/index.html" target="_blank" rel="noreferrer">
                {t("Privacy details", "隐私说明")}
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
