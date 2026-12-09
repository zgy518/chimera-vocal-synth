import { useEffect, useRef, useState } from "react";
import { useStore } from "../store.ts";
import { speakPhrases, speakText, stopSpeaking, speakingNow, soundingIpa } from "../speech.ts";
import { tokenizeIpa, type BodyMix, type PlannedSegment } from "../../wasm/engine.ts";
import { CONSONANTS_LEARN, VOWELS_LEARN, consonantPosture, fullPosture, postureForIpa, vowelFormants, vowelPosture, type LearnPhoneme } from "../phonemes.ts";
import { analyze, playClip, recordClip, scoreVowel, type Measurement } from "../../audio/pronunciation.ts";
import { ActionBar, PrimaryButton } from "./ActionBar.tsx";
import { Slider } from "./Controls.tsx";
import { Chip, Screen } from "./Screen.tsx";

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
function formantLine(m: Measurement, target: number[] | null): string {
  const f1 = Math.round(m.formants[0]);
  const f2 = Math.round(m.formants[1]);
  return target ? `F1 ${f1} · F2 ${f2} Hz (target ${Math.round(target[0])} · ${Math.round(target[1])})` : `F1 ${f1} · F2 ${f2} Hz`;
}

const scoreClass = (score: number): string => (score >= 80 ? "" : score >= 50 ? "ok" : "low");

/** The line under the score: the measured formants, or why there's no score yet. */
function detailText(result: { score: number | null; measure: Measurement }, kind: "vowel" | "consonant", target: number[] | null): string {
  if (result.score !== null) return formantLine(result.measure, target);
  if (kind === "consonant") return formantLine(result.measure, null);
  return result.measure.voiced
    ? "Couldn't measure the vowel's formants — hold a steady vowel a little longer."
    : "No voiced sound detected — say it longer and louder.";
}

/**
 * Learn mode's right column: pick an English phoneme to see the tongue, lips and jaw take its
 * posture on the head, and hear it slowly (the head above is driven by the engine, so the movement
 * matches the sound). The organs are named on the canvas; the Chinese hint stays here in the DOM.
 */
export function LearnRight() {
  const body = useStore((s) => s.body);
  const [rate, setRate] = useState(0.6);
  const [selected, setSelected] = useState<LearnPhoneme>(VOWELS_LEARN[0]);
  const [now, setNow] = useState<string | null>(null);
  const speaking = useSpeaking();
  const [recState, setRecState] = useState<"idle" | "recording" | "analyzing">("idle");
  const [clip, setClip] = useState<AudioBuffer | null>(null);
  const [result, setResult] = useState<{ score: number | null; measure: Measurement } | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [word, setWord] = useState("think");
  const [wordSegs, setWordSegs] = useState<PlannedSegment[]>([]);

  // show the chosen sound's posture at once; tipFree=false so an explicit tongue-tip target is drawn
  const applyPosture = (p: LearnPhoneme, b: BodyMix, r: number) => {
    const partial = p.kind === "vowel" ? vowelPosture(p, b) : consonantPosture(p.ipa, b, r);
    if (partial) useStore.getState().setArtic(fullPosture(partial), false);
  };

  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const rateRef = useRef(rate);
  rateRef.current = rate;

  // the target posture follows the body: its calibration changes when male/female/child does
  useEffect(() => {
    applyPosture(selectedRef.current, body, rateRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body]);

  // highlight the phoneme sounding now (plan segments), as the consonant chart does in Speak
  useEffect(() => {
    const id = setInterval(() => setNow(soundingIpa()), 60);
    return () => clearInterval(id);
  }, []);

  const say = (p: LearnPhoneme) => {
    setSelected(p);
    const st = useStore.getState();
    applyPosture(p, st.body, rateRef.current);
    void st.start().then(() => {
      const s = useStore.getState();
      if (!s.started) return; // the start error shows on the bar
      const ipa = p.kind === "vowel" ? `ˈ${p.ipa}` : `ˈɑ${p.ipa}ɑ`;
      speakPhrases([{ segments: tokenizeIpa(ipa), intonation: "flat" }], { body: s.body, rate: rateRef.current, f0: s.source.f0 });
    });
  };

  const sayRef = useRef(say);
  sayRef.current = say;
  const press = () => {
    if (speakingNow()) return stopSpeaking();
    sayRef.current(selectedRef.current);
  };

  // record the learner saying the selected sound, then measure it (vowels scored against the target)
  const record = async () => {
    if (recState !== "idle") return;
    setRecError(null);
    setResult(null);
    setRecState("recording");
    stopSpeaking();
    const target = selectedRef.current;
    try {
      const buffer = await recordClip(2500);
      setClip(buffer);
      setRecState("analyzing");
      const measure = analyze(buffer);
      const tf = target.kind === "vowel" ? vowelFormants(target, useStore.getState().body) : null;
      const measurable = !!tf && measure.formants[0] > 0 && measure.formants[1] > 0;
      setResult({ score: measurable ? scoreVowel(tf, measure.formants) : null, measure });
    } catch (e) {
      setRecError(e instanceof Error ? e.message : String(e));
    } finally {
      setRecState("idle");
    }
  };
  const targetFormants = selected.kind === "vowel" ? vowelFormants(selected, body) : null;

  // say a whole word, then show its phonemes (the strip highlights the one sounding now)
  const sayWord = async () => {
    const text = word.trim();
    if (!text) return;
    stopSpeaking();
    const st = useStore.getState();
    await st.start();
    const s = useStore.getState();
    if (!s.started) return;
    const sp = await speakText(text, { ipa: false, lang: "en", body: s.body, rate: rateRef.current, f0: s.source.f0 });
    if (sp) setWordSegs(sp.plan.segments);
  };
  // click a phoneme in the strip: take its posture and say it
  const sayIpa = (ipa: string) => {
    const st = useStore.getState();
    const { kind, partial } = postureForIpa(ipa, st.body, rateRef.current);
    if (partial) st.setArtic(fullPosture(partial), false);
    void st.start().then(() => {
      const s = useStore.getState();
      if (!s.started) return;
      const carrier = kind === "vowel" ? `ˈ${ipa}` : `ˈɑ${ipa}ɑ`;
      speakPhrases([{ segments: tokenizeIpa(carrier), intonation: "flat" }], { body: s.body, rate: rateRef.current, f0: s.source.f0 });
    });
  };

  return (
    <div className="right right-learn">
      <ActionBar label="Learn" onSpace={press}>
        <PrimaryButton label="Say it" playing={speaking} onClick={press} />
        <div className="act-slider">
          <Slider label="Speed" value={rate} min={0.5} max={1.2} onChange={setRate} format={(v) => `${v.toFixed(2)}×`} />
        </div>
      </ActionBar>
      <Screen className="s-learn-vowels" title="Vowels" sub="元音">
        <PhonemeGrid list={VOWELS_LEARN} selected={selected} now={selected.kind === "vowel" ? now : null} onPick={say} />
      </Screen>
      <Screen className="s-learn-cons" title="Consonants" sub="辅音">
        <PhonemeGrid list={CONSONANTS_LEARN} selected={selected} now={selected.kind === "consonant" ? now : null} onPick={say} />
      </Screen>
      <Screen className="s-learn-word" title="Word" sub="单词">
        <div className="learn-word">
          <input
            value={word}
            onChange={(e) => setWord(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void sayWord();
              e.stopPropagation();
            }}
            placeholder="type a word"
            aria-label="Word to say"
          />
          <Chip toggle={false} onClick={() => void sayWord()}>
            Say
          </Chip>
        </div>
        {wordSegs.length > 0 && (
          <div className="word-strip">
            {wordSegs.map((seg, i) => (
              <button key={i} className={`word-seg${seg.ipa === now ? " now" : ""}`} onClick={() => sayIpa(seg.ipa)} title="See this sound">
                {seg.ipa}
              </button>
            ))}
          </div>
        )}
      </Screen>
      <Screen className="s-learn-hint" title="Selected" sub="所选音">
        <div className="learn-hint">
          <div className="learn-head">
            <span className="learn-ipa" lang="en">{selected.ipa}</span>
            <span className="learn-example">{selected.example}</span>
          </div>
          <p className="learn-zh" lang="zh-Hans">
            {selected.zh}
          </p>
          <div className="learn-rec">
            <Chip on={recState === "recording"} toggle={false} onClick={() => void record()} disabled={recState !== "idle"}>
              {recState === "recording" ? "Recording…" : recState === "analyzing" ? "Analysing…" : "Record"}
            </Chip>
            {clip && (
              <Chip toggle={false} onClick={() => playClip(clip)}>
                Play mine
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
              <span className="score-detail">{detailText(result, selected.kind, targetFormants)}</span>
              {selected.kind === "consonant" && <span className="learn-note">元音才做共振峰打分；辅音请对照左侧口型与回放来练。</span>}
            </div>
          )}
          {recError && (
            <p className="learn-err" role="alert">
              {recError}
            </p>
          )}
        </div>
      </Screen>
    </div>
  );
}
