import type { Lang } from "../../wasm/engine.ts";
import { useT } from "../i18n.ts";
import { Chip } from "./Screen.tsx";

const LANGS: { value: Lang; label: string; name: string; zh: string }[] = [
  { value: "en", label: "EN", name: "English", zh: "英语" },
  { value: "tr", label: "TR", name: "Turkish", zh: "土耳其语" },
  { value: "fi", label: "FI", name: "Finnish", zh: "芬兰语" },
];

/** The language typed words are read in: language chips for a screen's tools. `off` lights none (IPA input). */
export function LangPick(props: { value: Lang; onChange: (l: Lang) => void; off?: boolean }) {
  const tr = useT();
  return (
    <div className="lang-pick" role="group" aria-label={tr("Language", "语言")}>
      {LANGS.map((l) => (
        <Chip key={l.value} on={!props.off && props.value === l.value} onClick={() => props.onChange(l.value)} title={tr(l.name, l.zh)} aria-label={tr(l.name, l.zh)}>
          {l.label}
        </Chip>
      ))}
    </div>
  );
}
