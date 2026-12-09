import { lazy, Suspense } from "react";
import { useStore } from "./store.ts";
import { SpeakRight, speechInfo, speechSlots, speechWords } from "./components/SpeakPanel.tsx";
import { LearnRight } from "./components/LearnPanel.tsx";
import { BestiaryRight } from "./components/BestiaryPanel.tsx";
import { CreatureView } from "./components/CreatureView.tsx";
import { BeatboxRight, BeatOverlay, beatInfo, beatSlots } from "./components/BeatboxPanel.tsx";
import { SingRight, singInfo, singWords } from "./components/SingPanel.tsx";
import { Face, FaceScreen, PlayRight, Shell, type ShellConfig } from "./shell.tsx";

// the duet page (`?show=<id>`): two 3D heads replaying a pre-rendered song
const DuetPage = lazy(() => import("./components/DuetPage.tsx").then((m) => ({ default: m.DuetPage })));

/** the show to play, from `?show=<id>` (a plain folder name under public/shows) */
function showId(): string | null {
  const id = new URLSearchParams(window.location.search).get("show");
  return id && /^[\w-]+$/.test(id) ? id : null;
}

/** The tall left screen: the face (or the creature) with its overlays. No title: it shows itself. */
function LeftScreen() {
  const mode = useStore((s) => s.mode);
  const bestiary = mode === "bestiary";
  return (
    <FaceScreen creature={bestiary}>
      <Suspense fallback={null}>
        {bestiary ? <CreatureView /> : mode === "speak" ? <Face slots={speechSlots} info={speechInfo} overlay={speechWords} /> : mode === "sing" ? <Face info={singInfo} overlay={singWords} /> : mode === "learn" ? <Face info={() => []} showFormants={false} /> : mode === "beatbox" ? <Face slots={beatSlots} info={beatInfo} showFormants={false} /> : <Face />}
      </Suspense>
      {mode === "beatbox" && <BeatOverlay />}
    </FaceScreen>
  );
}

const FULL: ShellConfig = {
  brand: { name: "Chimera", tagline: ["A voice grown from a simulated airway", "由一条模拟声道里“长”出来的人声"] },
  modes: [
    { value: "play", en: "Play", zh: "演奏" },
    { value: "speak", en: "Speak", zh: "朗读" },
    { value: "learn", en: "Learn", zh: "学习" },
    { value: "sing", en: "Sing", zh: "演唱" },
    { value: "bestiary", en: "Bestiary", zh: "兽苑" },
    { value: "beatbox", en: "Beatbox", zh: "口技" },
  ],
  showLinks: true,
};

function Wall() {
  const mode = useStore((s) => s.mode);
  return (
    <Shell
      config={FULL}
      left={<LeftScreen />}
      right={mode === "play" ? <PlayRight /> : mode === "speak" ? <SpeakRight /> : mode === "sing" ? <SingRight /> : mode === "learn" ? <LearnRight /> : mode === "beatbox" ? <BeatboxRight /> : <BestiaryRight />}
    />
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
