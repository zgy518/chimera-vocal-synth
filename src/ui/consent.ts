/**
 * The microphone consent the Learn mode asks for once. Recording is analysed on this device;
 * the gate is versioned so a change to what the notice promises can ask again.
 */
const KEY = "chimera.learn.micConsent";
export const MIC_CONSENT_VERSION = 1;

export interface MicConsent {
  version: number;
  /** epoch ms when it was given */
  at: number;
}

function read(): MicConsent | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const v = value as Partial<MicConsent>;
    return typeof v.version === "number" && typeof v.at === "number" ? { version: v.version, at: v.at } : null;
  } catch {
    return null;
  }
}

/** True when the current notice version has been accepted on this device. */
export function hasMicConsent(): boolean {
  return read()?.version === MIC_CONSENT_VERSION;
}

export function grantMicConsent(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify({ version: MIC_CONSENT_VERSION, at: Date.now() } satisfies MicConsent));
  } catch {
    /* private mode or quota: the dialog will ask again next time */
  }
}
