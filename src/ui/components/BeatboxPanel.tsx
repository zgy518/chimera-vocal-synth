import { useEffect, useRef, useState } from "react";
import { useStore } from "../store.ts";
import { engine } from "../../audio/AudioEngine.ts";
import { inPlugin } from "../../audio/pluginBridge.ts";
import { BEAT_SOUNDS, BEAT_PRESETS, formatBeat, parseBeat, type Airstream } from "../../wasm/engine.ts";
import { Keys, MidiButton } from "./Keys.tsx";
import { ActionBar, PrimaryButton } from "./ActionBar.tsx";
import { Menu } from "./Controls.tsx";
import { Chip, Screen } from "./Screen.tsx";
import { EncoderPages } from "./Encoder.tsx";
import { Spectrogram } from "./Spectrogram.tsx";
import type { InfoFn, SlotsFn } from "./AnatomyView.tsx";
import { V } from "../colors.ts";
import { MAX_BEAT_STEPS } from "../../wasm/wire.ts";
import { t, useT } from "../i18n.ts";

const AIR = (a: Airstream): string =>
  ({
    pulmonic: t("Breath out", "呼气"),
    ejective: t("Larynx piston", "喉部活塞"),
    click: t("Tongue suction", "舌吸"),
    ingressive: t("Breath in", "吸气"),
    voiced: t("Voice", "嗓音"),
  })[a];

const NOTE = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const noteName = (m: number) => `${NOTE[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

/** Step under the playhead, polled from telemetry (re-renders only when it changes). */
export function useBeatStep(): number {
  const [step, setStep] = useState(-1);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const s = engine.latest?.beatStep ?? -1;
      setStep((prev) => (prev === s ? prev : s));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return step;
}

/** Beatbox's readouts under the chin: the articulators a mouth drum uses */
export const beatSlots: SlotsFn = (_m, a, f) => [
  { label: t("Jaw", "下颌"), value: a.jaw.toFixed(1), unit: "cm", color: V.red },
  { label: t("Lips", "嘴唇"), value: a.lipAp < 0.05 ? t("Sealed", "闭合") : a.lipWidth < 0.55 ? t("Round", "圆拢") : t("Open", "张开"), color: V.pink },
  { label: t("Larynx", "喉部"), value: `${a.larynx >= 0 ? "+" : ""}${a.larynx.toFixed(1)}`, unit: "cm", color: V.green },
  { label: t("Soft palate", "软腭"), value: f.velumPort > 0.02 ? t("Open", "打开") : t("Shut", "关闭"), color: V.white },
];
/** the big symbol owns the top right, so nothing else is written there */
export const beatInfo: InfoFn = () => [];

function Pads() {
  const tr = useT();
  const beatHit = useStore((s) => s.beatHit);
  const [lit, setLit] = useState<string | null>(null);
  const timer = useRef(0);
  const hit = (id: string) => {
    beatHit(id);
    setLit(id);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setLit(null), 160);
  };
  const hitRef = useRef(hit);
  hitRef.current = hit;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t && t.tagName === "SELECT") return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && (t as HTMLInputElement).type !== "range" && (t as HTMLInputElement).type !== "checkbox") return;
      const i = "1234567890".indexOf(e.key);
      if (i >= 0 && i < BEAT_SOUNDS.length) {
        hitRef.current(BEAT_SOUNDS[i].id);
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="pads">
      {BEAT_SOUNDS.map((s, i) => (
        <button
          key={s.id}
          className={`pad pad-${s.role}${lit === s.id ? " lit" : ""}`}
          onPointerDown={() => hit(s.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              hit(s.id);
            }
          }}
          title={s.hint}
          aria-label={`${s.name}: ${s.hint}. ${tr("Key", "按键")} ${(i + 1) % 10}`}
        >
          <span className="pad-sym">{s.id}</span>
          <span className="pad-name">{s.name}</span>
          <span className="pad-air">{AIR(s.airstream)}</span>
          <span className="pad-key" aria-hidden="true">
            {(i + 1) % 10}
          </span>
        </button>
      ))}
    </div>
  );
}

function Sequencer() {
  const tr = useT();
  const beat = useStore((s) => s.beat);
  const toggle = useStore((s) => s.toggleBeatStep);
  const now = useBeatStep();
  return (
    <div className="seq-grid" style={{ "--steps": beat.steps.length } as React.CSSProperties} role="grid" aria-label={tr("Beat pattern: one sound per step", "节拍型：每一步一种声音")}>
      {BEAT_SOUNDS.map((s) => (
        <div className="seq-row" role="row" key={s.id}>
          <span className="seq-label" role="rowheader">
            <b>{s.id}</b> {s.name}
          </span>
          {beat.steps.map((st, i) => {
            const on = st?.id === s.id;
            return (
              <button
                key={i}
                role="gridcell"
                className={`cell${on ? " on" : ""}${i === now ? " now" : ""}${i % 4 === 0 ? " downbeat" : ""}`}
                onClick={() => toggle(i, s.id)}
                aria-pressed={on}
                aria-label={`${s.name}, ${tr("step", "步")} ${i + 1}`}
              >
                {on && s.id === "m" && st?.note !== undefined ? <span className="cell-note">{noteName(st.note)}</span> : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Beatbox's main button: play or stop the beat; the pattern and the close-mic effect beside it. */
function BeatActions() {
  const tr = useT();
  const playing = useStore((s) => s.beat.playing);
  const preset = useStore((s) => s.beat.preset);
  const setPlaying = useStore((s) => s.setBeatPlaying);
  const follow = useStore((s) => s.beat.follow);
  const following = useStore((s) => s.beat.following);
  const setFollow = useStore((s) => s.setBeatFollow);
  const loadPreset = useStore((s) => s.loadBeatPreset);
  const mic = useStore((s) => s.mic);
  const setMic = useStore((s) => s.setMic);
  const press = () => !following && setPlaying(!playing);
  return (
    <ActionBar label={tr("Beat", "节拍")} onSpace={press}>
      <PrimaryButton label={tr("Play beat", "播放节拍")} playing={playing} busy={following ? tr("With host", "随宿主") : null} title={following ? tr("The host's transport is running the beat", "宿主走带正在运行节拍") : undefined} onClick={press} />
      <Menu
        label={tr("Pattern", "节奏型")}
        value={preset ?? ""}
        options={[...(preset ? [] : [{ value: "", label: tr("Your beat", "你的节拍"), disabled: true }]), ...BEAT_PRESETS.map((p) => ({ value: p.name, label: p.name }))]}
        onChange={(name) => loadPreset(name)}
      />
      {/* an effect on the sound, not the microphone: "Close mic" read as "shut the mic" */}
      <Chip on={mic} onClick={() => setMic(!mic)} title={tr("Close-mic effect: the bass, presence and squash of a mic held to the lips", "近麦效果：话筒贴近嘴唇时的低频、临场感和压缩感")}>
        {tr("Mic FX", "近麦效果")}
      </Chip>
      {inPlugin && (
        <Chip on={follow} onClick={() => setFollow(!follow)} title={tr("Run the pattern with the host's transport, at its tempo", "跟随宿主走带、按其速度运行节奏型")}>
          {tr("Follow", "跟随")}
        </Chip>
      )}
    </ActionBar>
  );
}

function Transport() {
  const tr = useT();
  const beat = useStore((s) => s.beat);
  const setTempo = useStore((s) => s.setBeatTempo);
  return (
    <EncoderPages
      label={tr("Transport", "走带")}
      columns={2}
      pages={[
        {
          name: tr("Tempo", "速度"),
          encoders: [
            { label: tr("Tempo", "速度"), value: beat.following ? beat.hostBpm : beat.bpm, min: 60, max: 240, step: 1, onChange: (v) => setTempo({ bpm: Math.round(v) }), format: (v) => ({ value: String(Math.round(v)), unit: "bpm" }) },
            { label: tr("Swing", "摇摆"), value: beat.swing, min: 0, max: 0.6, onChange: (v) => setTempo({ swing: v }), format: (v) => ({ value: String(Math.round(v * 100)), unit: "%" }) },
          ],
        },
      ]}
    />
  );
}

/** The pattern typed out, in the sequencer's header: edit either one. */
function BeatText() {
  const tr = useT();
  const steps = useStore((s) => s.beat.steps);
  const setSteps = useStore((s) => s.setBeatSteps);
  const [text, setText] = useState(() => formatBeat(steps));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(formatBeat(steps));
  }, [steps]);
  return (
    <label className="sbn">
      <span className="dim">{tr("Beat as text", "节拍文本")}</span>
      <input
        value={text}
        title={tr(
          `B kick, t hat, Pf snare, K rimshot, ^K inward, ! click, m hum (m:43 sets its note), . rest. Up to ${MAX_BEAT_STEPS} steps.`,
          `B 底鼓，t 踩镲，Pf 军鼓，K 边击，^K 吸气，! 嗒，m 哼鸣（m:43 设定音高），. 休止。最多 ${MAX_BEAT_STEPS} 步。`,
        )}
        placeholder="B . t . | Pf . t ."
        spellCheck={false}
        onFocus={() => (editing.current = true)}
        onBlur={() => {
          editing.current = false;
          setText(formatBeat(steps));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const parsed = parseBeat(e.target.value);
          if (parsed.length) setSteps(parsed);
        }}
      />
    </label>
  );
}

/** Beatbox mode's right column: the beat button, the step sequencer (and the beat as text), the waterfall, the pads, tempo, the keys (hum bass). */
export function BeatboxRight() {
  const tr = useT();
  return (
    <div className="right right-beatbox">
      <BeatActions />
      <Screen className="s-seq" title={tr("Step sequencer", "步进音序器")} tools={<BeatText />}>
        <Sequencer />
      </Screen>
      <Screen watch className="s-wf" title={tr("Spectrogram", "频谱图")}>
        <Spectrogram />
      </Screen>
      <Screen className="s-pads" title={tr("Pads", "打击垫")}>
        <Pads />
      </Screen>
      <Screen className="s-transport" title={tr("Tempo", "速度")}>
        <Transport />
      </Screen>
      {/* the keys hum a bass note under the beat */}
      <Screen className="s-keys s-keys-compact" title={tr("Bass", "低音")} tools={<MidiButton />}>
        <Keys />
      </Screen>
    </div>
  );
}

/** The sound being made, in big outlined letters over the face, fading after each hit. */
export function BeatOverlay() {
  const tr = useT();
  const steps = useStore((s) => s.beat.steps);
  const playing = useStore((s) => s.beat.playing);
  const now = useBeatStep();
  const cell = now >= 0 ? steps[now] : null;
  if (!playing || !cell) return null;
  const s = BEAT_SOUNDS.find((x) => x.id === cell.id);
  return (
    <div className="beat-overlay" data-layout="overlay" aria-hidden="true" key={now}>
      <span className="beat-sym">{cell.id}</span>
      <span className="beat-name">{s?.name}</span>
      {s && <span className="beat-air">{AIR(s.airstream)}</span>}
      <span className="beat-step">
        {tr(`Step ${String(now + 1).padStart(2, "0")} / ${steps.length}`, `第 ${String(now + 1).padStart(2, "0")} 步 / ${steps.length}`)}
      </span>
    </div>
  );
}
