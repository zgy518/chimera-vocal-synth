/**
 * The microphone consent gate: a versioned localStorage record. A changed or malformed record
 * must not count as consent, or a new notice could never be shown.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { grantMicConsent, hasMicConsent, MIC_CONSENT_VERSION } from "../src/ui/consent.ts";

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};

describe("microphone consent", () => {
  beforeEach(() => store.clear());

  test("no record means no consent", () => {
    expect(hasMicConsent()).toBe(false);
  });

  test("granting stores the current version", () => {
    grantMicConsent();
    expect(hasMicConsent()).toBe(true);
    expect(JSON.parse(store.get("chimera.learn.micConsent")!).version).toBe(MIC_CONSENT_VERSION);
  });

  test("an older version asks again", () => {
    store.set("chimera.learn.micConsent", JSON.stringify({ version: MIC_CONSENT_VERSION - 1, at: 1 }));
    expect(hasMicConsent()).toBe(false);
  });

  test("malformed or incomplete data is not consent", () => {
    store.set("chimera.learn.micConsent", "{not json");
    expect(hasMicConsent()).toBe(false);
    store.set("chimera.learn.micConsent", JSON.stringify({ version: MIC_CONSENT_VERSION }));
    expect(hasMicConsent()).toBe(false);
    store.set("chimera.learn.micConsent", JSON.stringify("yes"));
    expect(hasMicConsent()).toBe(false);
  });
});
