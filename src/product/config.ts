/**
 * The product page's identity: only Play, Speak and Learn, no links to the synth's plugin or
 * source, and a Chinese-first brand. The name is a placeholder — one line to replace when the
 * product is named.
 */
import type { ShellConfig } from "../ui/shell.tsx";

export const PRODUCT: ShellConfig = {
  brand: { name: "清音", tagline: ["English pronunciation, practised on a simulated airway", "把英语发音，练在一条模拟声道上"] },
  modes: [
    { value: "play", en: "Play", zh: "演奏" },
    { value: "speak", en: "Speak", zh: "朗读" },
    { value: "learn", en: "Learn", zh: "学习" },
  ],
  showLinks: false,
  showLangToggle: true,
  legalHref: "/about/index.html",
};
