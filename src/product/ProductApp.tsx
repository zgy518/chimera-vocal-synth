import { Suspense } from "react";
import { useStore } from "../ui/store.ts";
import { Face, FaceScreen, PlayRight, Shell } from "../ui/shell.tsx";
import { SpeakRight, speechInfo, speechSlots, speechWords } from "../ui/components/SpeakPanel.tsx";
import { LearnRight } from "../ui/components/LearnPanel.tsx";
import { PRODUCT } from "./config.ts";

/** The face for the product's three modes (Learn names organs, which only the 2D cutaway draws). */
function ProductLeftScreen() {
  const mode = useStore((s) => s.mode);
  return (
    <FaceScreen>
      <Suspense fallback={null}>
        {mode === "speak" ? <Face slots={speechSlots} info={speechInfo} overlay={speechWords} /> : mode === "learn" ? <Face info={() => []} showFormants={false} /> : <Face />}
      </Suspense>
    </FaceScreen>
  );
}

export function ProductApp() {
  const mode = useStore((s) => s.mode);
  return (
    <Shell
      config={PRODUCT}
      left={<ProductLeftScreen />}
      right={mode === "play" ? <PlayRight /> : mode === "speak" ? <SpeakRight /> : <LearnRight />}
    />
  );
}
