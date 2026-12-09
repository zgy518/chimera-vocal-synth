/**
 * The product page's entry: load the engine (wasm) first — the UI modules call into it as they
 * load — then import and render the focused app. A failed load can be retried.
 */
import "../ui/styles.css";
import { initChimera } from "../wasm/chimera.ts";

const root = document.getElementById("root")!;

async function boot(): Promise<void> {
  try {
    await initChimera();
    const { mountProduct } = await import("./mount.tsx");
    mountProduct(root);
  } catch (err) {
    root.replaceChildren();
    const box = document.createElement("div");
    box.className = "boot-error";
    const msg = document.createElement("p");
    msg.textContent = `发音引擎未能加载：${err instanceof Error ? err.message : String(err)}`;
    const retry = document.createElement("button");
    retry.className = "primary";
    retry.textContent = "重试";
    retry.onclick = () => void boot();
    box.append(msg, retry);
    root.append(box);
  }
}

void boot();
