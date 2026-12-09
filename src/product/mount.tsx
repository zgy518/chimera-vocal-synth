import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ProductApp } from "./ProductApp.tsx";
import { useStore } from "../ui/store.ts";
import { engine } from "../audio/AudioEngine.ts";

export function mountProduct(root: HTMLElement): void {
  // Enter Learn the way the tab click does, before the first render: it snapshots the pose and
  // organ-label setting and turns the labels on; LearnPanel then applies the first vowel.
  useStore.getState().setMode("learn");
  // console/debug handle (used by the browser smoke test)
  (window as unknown as { __chimeraEngine: typeof engine }).__chimeraEngine = engine;
  root.replaceChildren();
  createRoot(root).render(
    <StrictMode>
      <ProductApp />
    </StrictMode>,
  );
}
