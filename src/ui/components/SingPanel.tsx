import { useEffect, useRef, useState } from "react";
import { inPlugin } from "../../audio/pluginBridge.ts";
import { useStore } from "../store.ts";
import { useSing, playTune, stopSinging, soundingSyllable, sungNow, TUNES, ensureDictionary } from "../singing.ts";
import { engine } from "../../audio/AudioEngine.ts";
import { canRecord, Clip } from "../../song/record.ts";
import { mouthWords } from "../mouthWords.ts";
import { V } from "../colors.ts";
import { Keys, MidiButton } from "./Keys.tsx";
import { ActionBar, PrimaryButton } from "./ActionBar.tsx";
import { Menu } from "./Controls.tsx";
import { PianoRoll } from "./PianoRoll.tsx";
import { SpectrumView } from "./SpectrumView.tsx";
import { Chip, Screen } from "./Screen.tsx";
import { LangPick } from "./LangPick.tsx";
import { EncoderPages } from "./Encoder.tsx";
import { noteName } from "./VoiceControls.tsx";
import type { InfoFn } from "./AnatomyView.tsx";
import { t, useT } from "../i18n.ts";

/** epilarynx narrowing for the singer's ring (measured: +3 to +12 dB at 2.4–3.6 kHz, adult male) */
const RING = 0.85;

/** the syllable being sung now: the tune's, or the one the held key is singing */
function syllableNow(): string | null {
  const s = useSing.getState();
  if (s.playing) return s.syllables[s.at]?.text ?? null;
  return soundingSyllable();
}

/** the syllable being sung, at the mouth */
export const singWords = mouthWords(sungNow, V.green);

/** Sing mode's lines over the face: the note, the syllable, the ring */
export const singInfo: InfoFn = (_m, _f, tele) => {
  const out: string[] = [];
  if (tele && tele.t.voicing > 0.3) out.push(`${t("Note", "音符")} ${noteName(tele.t.f0)} ${tele.t.f0.toFixed(0)} Hz`);
  const syl = syllableNow();
  if (syl) out.push(`${t("Syllable", "音节")} ${syl}`);
  out.push(useStore.getState().artic.epilarynx >= RING - 0.05 ? t("Ring on", "咽环开") : t("Ring off", "咽环关"));
  return out;
};

function Lyrics() {
  const tr = useT();
  const lyrics = useSing((s) => s.lyrics);
  const lang = useSing((s) => s.lang);
  const syllables = useSing((s) => s.syllables);
  const cursor = useSing((s) => s.cursor);
  const demo = useSing((s) => s.playing);
  const sungAt = useSing((s) => s.at);
  const setLyrics = useSing((s) => s.setLyrics);
  const setCursor = useSing((s) => s.setCursor);
  const at = demo ? sungAt : -1;
  const done = demo ? sungAt : cursor;
  return (
    <div className="lyrics">
      <textarea
        value={lyrics}
        onChange={(e) => setLyrics(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        rows={Math.min(4, lyrics.split("\n").length)}
        lang={lang}
        aria-label={tr("Lyrics to sing", "要演唱的歌词")}
        placeholder={tr("Type the words to sing", "输入要演唱的歌词")}
        title={tr(
          "Sing sings these words to the tune, a line to each of its phrases. Each key sings the next syllable; hold a key while you press the next one to sing legato. A lone “-” between words holds a vowel over several notes; hyphens split a word your way (“ti-ger”).",
          "演唱模式把这些歌词唱进所选曲调，每一行对应一个乐句。每按一个键唱下一个音节；按住一个键再按下一个键即可连唱（legato）。词与词之间单独一个“-”可让一个元音延展跨越多个音；连字符则按你的方式拆分单词（如“ti-ger”）。",
        )}
      />
      <div className="syllables" role="group" aria-label={tr("Syllables. Each note sings the marked one; choose another to start there.", "音节。每个音唱出被标记的那个音节；选择另一个可以从那里开始。")}>
        {syllables.map((s, i) => (
          <span key={i} className={`syl-wrap${s.wordEnd ? " word-end" : ""}`}>
            <button
              className={`syl${!demo && i === cursor ? " next" : ""}${i === at ? " now" : ""}${i < done ? " sung" : ""}${s.melisma ? " held" : ""}`}
              onClick={() => setCursor(i)}
              aria-current={!demo && i === cursor ? "step" : undefined}
              title={s.melisma ? tr("Held vowel: carries the previous syllable onto this note", "延展元音：把上一个音节延续到这个音") : `${tr("Sing from", "从这里唱")} “${s.text}”`}
            >
              {s.text}
            </button>
            {s.phraseEnd && (
              <span className="breath-mark" aria-label={tr("breath", "换气")}>
                ’
              </span>
            )}
          </span>
        ))}
        {!syllables.length && <span className="dim">{tr("No words: the keys sing “ah”.", "没有歌词：按键唱“ah”。")}</span>}
        <Chip toggle={false} className="from-start" onClick={() => setCursor(0)} disabled={cursor === 0 && !demo}>
          {tr("From the start", "从头开始")}
        </Chip>
      </div>
    </div>
  );
}

/** The language Latin-script words are read in, in Sing and Speak (other scripts are read by their own). */
function LyricsLang() {
  const lang = useSing((s) => s.lang);
  const setLang = useSing((s) => s.setLang);
  return <LangPick value={lang} onChange={setLang} />;
}

function SongControls() {
  const tr = useT();
  const source = useStore((s) => s.source);
  const setSource = useStore((s) => s.setSource);
  const epilarynx = useStore((s) => s.artic.epilarynx);
  const setArtic = useStore((s) => s.setArtic);
  const vibrato = useSing((s) => s.vibrato);
  const setVibrato = useSing((s) => s.setVibrato);
  const tempo = useSing((s) => s.tempo);
  const setTempo = useSing((s) => s.setTempo);
  const key = useSing((s) => s.key);
  const setKey = useSing((s) => s.setKey);
  return (
    <EncoderPages
      label={tr("Song voice", "演唱音色")}
      pages={[
        {
          name: tr("Song", "歌声"),
          encoders: [
            { label: tr("Vibrato", "颤音"), value: vibrato, min: 0, max: 80, step: 1, onChange: (v) => setVibrato(Math.round(v)), format: (v) => ({ value: String(Math.round(v)), unit: "cents" }) },
            { label: tr("Rate", "速率"), value: source.vibratoRate, min: 3.5, max: 7.5, onChange: (v) => setSource({ vibratoRate: v }), format: (v) => ({ value: v.toFixed(1), unit: "Hz" }) },
            { label: tr("Breathy", "气声"), value: source.breathiness, min: 0, max: 1, onChange: (v) => setSource({ breathiness: v }), format: (v) => ({ value: String(Math.round(v * 100)), unit: "%" }) },
            // the singer's ring narrows the tube just above the folds, adding the bright band near 3 kHz
            { label: tr("Ring", "咽环"), value: epilarynx, min: 0, max: 1, onChange: (v) => setArtic({ epilarynx: v }), format: (v) => ({ value: String(Math.round(v * 100)), unit: "%" }) },
          ],
        },
        // the tune's speed and key, from the next time Sing is pressed (the plugin has no tunes: the host plays)
        ...(inPlugin
          ? []
          : [
              {
                name: tr("Tune", "曲调"),
                encoders: [
                  { label: tr("Tempo", "速度"), value: tempo, min: 0.5, max: 1.5, step: 0.05, onChange: (v: number) => setTempo(Math.round(v * 20) / 20), format: (v: number) => ({ value: String(Math.round(v * 100)), unit: "%" }) },
                  { label: tr("Key", "调性"), value: key, min: -12, max: 12, step: 1, onChange: (v: number) => setKey(Math.round(v)), format: (v: number) => ({ value: (v > 0.5 ? "+" : "") + String(Math.round(v)), unit: "semitones" }) },
                ],
              },
            ]),
        {
          name: tr("Tone", "音色"),
          encoders: [{ label: tr("Bright", "明亮度"), value: source.brightness, min: 0, max: 1, onChange: (v) => setSource({ brightness: v }), format: (v) => ({ value: String(Math.round(v * 100)), unit: "%" }) }],
        },
      ]}
    />
  );
}

/**
 * Sing's main button: sing the lyrics to the chosen tune, or stop. A song getting ready (audio
 * starting, the dictionary loading) counts as playing: Stop cancels it, and choosing another tune
 * replaces it. Record video sings it again into a clip of the face screen (Share and Save once it's done).
 */
function SingActions() {
  const tr = useT();
  const start = useStore((s) => s.start);
  const playing = useSing((s) => s.playing);
  const tune = useSing((s) => s.tune);
  const setTune = useSing((s) => s.setTune);
  const [pending, setPending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [clip, setClip] = useState<{ file: File; url: string } | null>(null);
  /** bumped by every start and stop: a start still waiting no longer counts */
  const request = useRef(0);
  /** bumped by every Record video: a clip still being finished for an earlier one isn't offered */
  const take = useRef(0);
  /** the clip recording now, if any (one at a time) */
  const recorder = useRef<Clip | null>(null);
  // the audio must be running: if it failed to start, nothing is planned and the error shows
  const ready = async () => {
    await start();
    if (!useStore.getState().started) throw new Error("no audio");
  };
  const drop = () => {
    recorder.current?.cancel();
    recorder.current = null;
    setRecording(false);
  };
  // the clip's life is the tune's run: it starts as the tune is sent (never for a start that was
  // cancelled), is saved when it's sung to the end, and goes when it's stopped from anywhere
  const sing = (id: string, record = false) => {
    const n = ++request.current;
    const k = record ? ++take.current : take.current;
    drop();
    setPending(true);
    let mine: Clip | null = null;
    const hooks = !record
      ? {}
      : {
          onStart: () => {
            const face = () => document.querySelector<HTMLCanvasElement>(".screen.left canvas");
            const audio = engine.recordStream();
            if (n !== request.current || !face() || !audio) throw new Error("not recording");
            mine = recorder.current = new Clip(face, audio);
            setRecording(true);
            setClip(null);
          },
          onEnd: () => {
            const c = mine;
            if (!c || recorder.current !== c) return;
            recorder.current = null;
            setRecording(false);
            c.stop(`chimera-${id}`)
              .then((file) => take.current === k && setClip({ file, url: URL.createObjectURL(file) }))
              .catch((e) => console.warn("Record video:", e));
          },
          onStop: () => {
            if (mine && recorder.current === mine) drop();
          },
        };
    // a clip waits for the last sound (the song this one replaces) to die away, or it opens on its tail
    const go = record ? async () => (await ready(), await engine.quiet()) : ready;
    playTune(id, useStore.getState().body, go, hooks)
      .catch(() => {})
      .finally(() => request.current === n && setPending(false));
  };
  const stop = () => {
    request.current++; // the song getting ready, if any, no longer counts
    setPending(false);
    stopSinging(); // its run's onStop drops the clip
    drop();
  };
  useEffect(() => () => void (clip && URL.revokeObjectURL(clip.url)), [clip]);
  // leaving Sing: nothing still starting may begin a clip, and one recording goes
  useEffect(
    () => () => {
      request.current++;
      take.current++;
      recorder.current?.cancel();
      recorder.current = null;
    },
    [],
  );
  const press = () => (playing || pending ? stop() : sing(tune));
  const share = clip && typeof navigator.canShare === "function" && navigator.canShare({ files: [clip.file] });
  return (
    <ActionBar label={tr("Song", "歌声")} onSpace={press}>
      <PrimaryButton label={tr("Sing", "演唱")} stopLabel={tr("Stop", "停止")} startingLabel={tr("Starting…", "启动中…")} playing={(!!playing || pending) && !recording} busy={recording ? tr("Recording…", "录制中…") : null} onClick={press} />
      <Menu
        label={tr("Tune", "曲调")}
        icon="note"
        value={tune}
        options={TUNES.map((t) => ({ value: t.id, label: t.name }))}
        onChange={(id) => {
          setTune(id);
          if ((playing || pending) && !recording) sing(id);
        }}
      />
      {canRecord() && (
        <Chip toggle={false} onClick={() => (recording ? stop() : sing(tune, true))} title={tr("Sing it again and record the face into a video", "再唱一遍，并把面部画面录成视频")}>
          {recording ? tr("Cancel", "取消") : tr("Record video", "录制视频")}
        </Chip>
      )}
      {clip && share && (
        <Chip toggle={false} tone="amber" onClick={() => void navigator.share({ files: [clip.file] }).catch(() => {})}>
          {tr("Share", "分享")}
        </Chip>
      )}
      {clip && (
        <a className="chip" href={clip.url} download={clip.file.name}>
          {tr("Save", "保存")}
        </a>
      )}
    </ActionBar>
  );
}

/** Sing mode's right column: the song button, the pitch roll, the lyrics, the spectrum with the ring, the song voice, the keys. */
export function SingRight() {
  const tr = useT();
  // the pronouncing dictionary for the lyrics: here rather than on the mode switch, since the app
  // opens on Sing without one
  useEffect(ensureDictionary, []);
  const ring = useStore((s) => s.artic.epilarynx >= RING - 0.05);
  const next = useSing((s) => (s.playing ? null : (s.syllables[s.cursor]?.text ?? null)));
  return (
    <div className="right right-sing">
      {/* the plugin sings what the host plays: no tunes to sing or record */}
      {!inPlugin && <SingActions />}
      <Screen watch className="s-roll" title={tr("Pitch", "音高")}>
        <PianoRoll />
      </Screen>
      <Screen className="s-lyrics" title={tr("Lyrics", "歌词")} tools={inPlugin ? undefined : <LyricsLang />}>
        <Lyrics />
      </Screen>
      <Screen watch className="s-spec" title={tr("Spectrum", "频谱")} sub={ring ? tr("Ring on", "咽环开") : ""}>
        <SpectrumView ring={ring} />
      </Screen>
      <Screen className="s-voice" title={tr("Voice", "音色")}>
        <SongControls />
      </Screen>
      <Screen className="s-keys" title={tr("Keys", "琴键")} sub={next ? tr("Next: ", "下一个：") + next : ""} tools={<MidiButton />}>
        <Keys />
      </Screen>
    </div>
  );
}
