import { lazy, Suspense, useEffect, useState } from "react";
import { useStore } from "./store.ts";
import { engine } from "../audio/AudioEngine.ts";
import { inPlugin } from "../audio/pluginBridge.ts";
import { AnatomyView } from "./components/AnatomyView.tsx";
import { TubeView } from "./components/TubeView.tsx";
import { Stroboscope } from "./components/Stroboscope.tsx";
import { SpectrumView } from "./components/SpectrumView.tsx";
import { VowelMap } from "./components/VowelMap.tsx";
import { VoiceControls } from "./components/VoiceControls.tsx";
import { Keys, MidiButton } from "./components/Keys.tsx";
import { ActionBar, PrimaryButton } from "./components/ActionBar.tsx";
import { Segmented, Toggle } from "./components/Controls.tsx";
import { Chip, Screen } from "./components/Screen.tsx";
import { SpeakRight, speechInfo, speechSlots, speechWords } from "./components/SpeakPanel.tsx";
import { LearnRight } from "./components/LearnPanel.tsx";
import { BestiaryRight } from "./components/BestiaryPanel.tsx";
import { CreatureView } from "./components/CreatureView.tsx";
import { BeatboxRight, BeatOverlay, beatInfo, beatSlots } from "./components/BeatboxPanel.tsx";
import { SingRight, singInfo, singWords } from "./components/SingPanel.tsx";
import type { Mode } from "./store.ts";
import type { BodyName } from "../worklet/protocol.ts";
import { BodyPad } from "./components/BodyPad.tsx";
import { ResizeGrip } from "./components/ResizeGrip.tsx";
import { presetOf, PRESETS } from "./body.ts";
import { useLang, useT } from "./i18n.ts";

// three.js only loads when the 3D view is first shown
const AnatomyView3D = lazy(() => import("./components/AnatomyView3D.tsx").then((m) => ({ default: m.AnatomyView3D })));
// the duet page (`?show=<id>`): two 3D heads replaying a pre-rendered song
const DuetPage = lazy(() => import("./components/DuetPage.tsx").then((m) => ({ default: m.DuetPage })));

/** the show to play, from `?show=<id>` (a plain folder name under public/shows) */
function showId(): string | null {
  const id = new URLSearchParams(window.location.search).get("show");
  return id && /^[\w-]+$/.test(id) ? id : null;
}

/** A one-button language switch: it shows the language you'd switch to. */
function LangToggle() {
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  return (
    <button
      type="button"
      className="lang-toggle"
      onClick={() => setLang(lang === "zh" ? "en" : "zh")}
      aria-label={lang === "zh" ? "Switch to English" : "切换到中文"}
      title={lang === "zh" ? "Switch to English" : "切换到中文"}
    >
      {lang === "zh" ? "EN" : "中文"}
    </button>
  );
}

function TopBar() {
  const t = useT();
  const started = useStore((s) => s.started);
  const volume = useStore((s) => s.volume);
  const setVolume = useStore((s) => s.setVolume);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const light = useStore((s) => s.lightAudio);
  const [load, setLoad] = useState(0);
  const [stopped, setStopped] = useState<string | null>(null);
  useEffect(() => {
    const id = setInterval(() => {
      setLoad(engine.load);
      if (inPlugin) setStopped(engine.error);
    }, 500);
    return () => clearInterval(id);
  }, []);
  return (
    <header className="topbar">
      <div className="brand">
        <span className="wordmark">Chimera</span>
        <span className="tagline">{t("A voice grown from a simulated airway", "由一条模拟声道里“长”出来的人声")}</span>
      </div>
      <Segmented<Mode>
        label={t("Mode", "模式")}
        value={mode}
        onChange={setMode}
        options={
          inPlugin
            ? [
                { value: "sing", label: "Sing" },
                { value: "play", label: "Play" },
                { value: "speak", label: "Speak" },
                { value: "beatbox", label: "Beatbox" },
              ]
            : [
                { value: "play", label: t("Play", "演奏") },
                { value: "speak", label: t("Speak", "朗读") },
                { value: "learn", label: t("Learn", "学习") },
                { value: "sing", label: t("Sing", "演唱") },
                { value: "bestiary", label: t("Bestiary", "兽苑") },
                { value: "beatbox", label: t("Beatbox", "口技") },
              ]
        }
      />
      <div className="topbar-right">
        <LangToggle />
        <label className="volume">
          <span>{t("Volume", "音量")}</span>
          <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} style={{ "--pos": `${volume * 100}%` } as React.CSSProperties} />
        </label>
        {stopped ? (
          <span className="load error">{stopped}</span>
        ) : started ? (
          <span className="load" title={t("Share of the audio thread's time budget used by the simulation", "模拟占用的音频线程时间预算") + (light ? t(". This device couldn't keep up at 48 kHz, so the voice runs at 32 kHz. Reload to try 48 kHz again.", "。这台设备跑不动 48 kHz，声音改用 32 kHz：更轻、稍闷。刷新可再试 48 kHz。") : "")}>
            {t("Engine load", "引擎负载")} {Math.round(load * 100)} %{light && " · 32 kHz"}
          </span>
        ) : null}
        {!inPlugin && (
          <a className="plugin-link" href="/plugin/" title={t("CHIMERA as a CLAP, VST3 and AU plugin for your DAW", "CHIMERA 的 CLAP/VST3/AU 插件（供 DAW 使用）")}>
            {t("Plugin", "插件")}
          </a>
        )}
        {!inPlugin && (
          <a className="repo-link" href="https://github.com/jamesondh/chimera-vocal-synth" target="_blank" rel="noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
              <path
                fill="currentColor"
                d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
              />
            </svg>
          </a>
        )}
      </div>
    </header>
  );
}

function ViewToggles() {
  const t = useT();
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const bestiary = useStore((s) => s.mode === "bestiary");
  const learn = useStore((s) => s.mode === "learn");
  return (
    <div className="view-toggles">
      {!bestiary && !learn && <Toggle label="3D" checked={view.threeD} onChange={(v) => setView({ threeD: v })} />}
      {!bestiary && <Toggle label={t("Organ names", "器官名称")} checked={view.organs} onChange={(v) => setView({ organs: v })} />}
      <Toggle label={t("Sound pressure", "声压")} checked={view.pressure} onChange={(v) => setView({ pressure: v })} />
      {!bestiary && <Toggle label={t("Airflow", "气流")} checked={view.particles} onChange={(v) => setView({ particles: v })} />}
      <Toggle label={bestiary ? t("Labels", "标注") : t("Measurements", "测量")} checked={view.calipers} onChange={(v) => setView({ calipers: v })} />
      {!bestiary && <Toggle label={t("Grid", "网格")} checked={view.grid} onChange={(v) => setView({ grid: v })} />}
    </div>
  );
}

/** The body, in the head's header: three presets and the triangle between them. */
function BodyControl() {
  const t = useT();
  const body = useStore((s) => s.body);
  const setBody = useStore((s) => s.setBody);
  return (
    <div className="body-control">
      <Segmented<BodyName>
        label={t("Body", "身型")}
        value={presetOf(body)}
        onChange={(b) => setBody(PRESETS[b])}
        options={[
          { value: "male", label: t("Male", "男声") },
          { value: "female", label: t("Female", "女声") },
          { value: "child", label: t("Child", "童声") },
        ]}
      />
      <BodyPad />
    </div>
  );
}

/** The tall left screen: the face (or the creature) with its overlays. No title: it shows itself. */
function LeftScreen() {
  const t = useT();
  const mode = useStore((s) => s.mode);
  const threeD = useStore((s) => s.view.threeD);
  const bestiary = mode === "bestiary";
  // Learn names the organs, which only the 2D cutaway draws: keep the head 2D there
  const Face = threeD && mode !== "learn" ? AnatomyView3D : AnatomyView;
  return (
    <Screen className="left" focus lead={bestiary ? undefined : <BodyControl />} label={bestiary ? t("Live creature airway", "实时动物声道") : t("Live vocal tract", "实时声道剖面")} tools={<ViewToggles />}>
      <Suspense fallback={null}>
        {bestiary ? <CreatureView /> : mode === "speak" ? <Face slots={speechSlots} info={speechInfo} overlay={speechWords} /> : mode === "sing" ? <Face info={singInfo} overlay={singWords} /> : mode === "learn" ? <Face info={() => []} showFormants={false} /> : mode === "beatbox" ? <Face slots={beatSlots} info={beatInfo} showFormants={false} /> : <Face />}
      </Suspense>
      {mode === "beatbox" && <BeatOverlay />}
    </Screen>
  );
}

/** Play's main button: breathe (the voice sounds while it's on), and Whisper beside it. */
function PlayActions() {
  const t = useT();
  const hold = useStore((s) => s.hold);
  const toggleBreath = useStore((s) => s.toggleBreath);
  const voiced = useStore((s) => s.source.voiced);
  const setSource = useStore((s) => s.setSource);
  return (
    <ActionBar label={t("Voice", "嗓音")} onSpace={() => void toggleBreath()}>
      <PrimaryButton label={t("Breathe", "呼吸")} icon="breath" playing={hold} onClick={() => void toggleBreath()} />
      <Chip on={!voiced} onClick={() => setSource({ voiced: !voiced })}>
        {t("Whisper", "气声")}
      </Chip>
    </ActionBar>
  );
}

function PlayRight() {
  const t = useT();
  const f0 = useStore((s) => s.source.f0);
  return (
    <div className="right right-play">
      <PlayActions />
      <Screen watch className="s-tube" title={t("Tube", "声道")} sub={t("Glottis to lips", "声门到双唇")}>
        <TubeView />
      </Screen>
      <Screen watch className="s-folds" title={t("Vocal folds", "声带")} sub={t("Slowed 100×", "慢放 100×")}>
        <Stroboscope />
      </Screen>
      <Screen watch className="s-spec" title={t("Spectrum", "频谱")}>
        <SpectrumView />
      </Screen>
      <Screen className="s-vowels" title={t("Vowels", "元音")} sub="F1 / F2">
        <VowelMap />
      </Screen>
      <Screen className="s-voice" title={t("Voice", "嗓音")}>
        <VoiceControls />
      </Screen>
      <Screen className="s-keys" title={t("Keys", "键盘")} sub={`${Math.round(f0)} Hz`} tools={<MidiButton />}>
        <Keys />
      </Screen>
    </div>
  );
}

export function App() {
  const show = showId();
  if (show)
    return (
      <Suspense fallback={null}>
        <DuetPage id={show} />
      </Suspense>
    );
  return <Wall />;
}

function Wall() {
  const mode = useStore((s) => s.mode);
  return (
    <div className={`app text-colors mode-${mode}${inPlugin ? " in-plugin" : ""}`}>
      <TopBar />
      <main className={`wall wall-${mode}`}>
        <LeftScreen />
        {mode === "play" ? <PlayRight /> : mode === "speak" ? <SpeakRight /> : mode === "sing" ? <SingRight /> : mode === "learn" ? <LearnRight /> : mode === "beatbox" ? <BeatboxRight /> : <BestiaryRight />}
      </main>
      {inPlugin && <ResizeGrip />}
    </div>
  );
}
