/**
 * A tiny UI-language preference. The web app opens in Chinese; `?lang=en`, a previous choice, or
 * the plugin (whose host tooling expects English) switch it to English. Components read strings
 * through useT() so they re-render when the learner flips the switch.
 */
import { create } from "zustand";
import { inPlugin } from "../audio/pluginBridge.ts";

export type Lang = "zh" | "en";
const KEY = "chimera.lang";

function initial(): Lang {
  if (typeof window === "undefined") return "en";
  if (inPlugin) return "en";
  const q = new URLSearchParams(window.location.search).get("lang");
  if (q === "en" || q === "zh") return q;
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "zh") return saved;
  } catch {
    /* private mode: no saved choice */
  }
  return "zh";
}

export const useLang = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: initial(),
  setLang: (l) => {
    set({ lang: l });
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* private mode: keep it in memory */
    }
  },
}));

/** The current string (for non-React call sites; components should use useT()). */
export const t = (en: string, zh: string): string => (useLang.getState().lang === "zh" ? zh : en);

/** A component's translate function; the component re-renders when the language changes. */
export function useT(): (en: string, zh: string) => string {
  const lang = useLang((s) => s.lang);
  return (en, zh) => (lang === "zh" ? zh : en);
}
