// Soft Proofing in the interface's language (Safelight 3.2.11, #326). Its text
// is keyed by the English: the panel, its dialogs and the double proof notice
// read it through api.i18n, and what it registers (the panel's title, the
// shortcut's name) Safelight translates under the same keys. Every locale file
// translates every key the extension shows. Profile names stay as the profile
// names them, and why a proof failed to bake stays as the error says it.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PROFILE_ERROR } from "../src/icc/profile";
import { activate, deactivate } from "../src/index";
import { ADD_ERROR, ProfileLibrary, type ProfileBytes } from "../src/library";
import { CLASS_LABELS, GROUP_TITLES, ProofPanel, UNAVAILABLE_LABELS } from "../src/Panel";
import { DEFAULT_PREFS, PREF_KEYS } from "../src/prefs";
import { React, initRuntime } from "../src/rt";
import type { Status, View, ViewState } from "../src/view";
import manifest from "../safelight.json";
import { WAIT_DELAY_MS, fakeApi, type Rig } from "./support/fake-api";
import { buildProfile, descTag, lutN } from "./support/icc-builder";

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "..", "locales");
const locale = (code: string): Record<string, string> => JSON.parse(readFileSync(join(LOCALES, `${code}.json`), "utf8"));
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const memoryBytes = (): ProfileBytes => {
  const held = new Map<string, Uint8Array>();
  return { get: async (id) => held.get(id) ?? null, put: async (id, b) => void held.set(id, b), remove: async (id) => void held.delete(id) };
};
const pass = lutN({ inputs: 3, outputs: 3, grid: 2, sampler: (v) => [...v] }, true);
const printer = (name: string) => buildProfile({ colorSpace: "CMY ", tags: { desc: descTag(name), A2B0: pass, B2A0: pass } });

afterEach(() => {
  cleanup();
  deactivate();
});

/** A view held in whatever state the test sets, apart from the proofing. */
function stillView(rig: Rig, state: Partial<ViewState> = {}): View {
  const store = rig.api.stores.create<ViewState>(() => ({ on: false, prefs: DEFAULT_PREFS, status: "off", error: null, toggle: () => {}, ...state }));
  return { store, stop: () => {} };
}

/** Every key Soft Proofing shows: what it registers, the double proof notice,
 *  what the panel asks for in each status and with a profile of the person's
 *  own, its dialogs, and the tables of what it can say about a profile. */
async function shownKeys(): Promise<Set<string>> {
  const keys = new Set<string>([
    manifest.name,
    ...Object.values(CLASS_LABELS),
    ...Object.values(GROUP_TITLES),
    ...Object.values(UNAVAILABLE_LABELS),
    ...Object.values(PROFILE_ERROR),
    ...Object.values(ADD_ERROR),
  ]);
  const rig = fakeApi();
  activate(rig.api, memoryBytes());
  for (const p of rig.panels) keys.add(p.title);
  for (const k of rig.keys) keys.add(k.label);
  rig.develop.setState({ proof: true });
  rig.keys[0].handler();
  expect(rig.notices).toHaveLength(1);

  initRuntime(rig.api);
  const library = new ProfileLibrary(rig.api.settings, memoryBytes());
  const statuses: [Status, string | null][] = [["loading", null], ["preparing", null], ["missing", null], ["failed", null], ["failed", "boom"]];
  for (const [status, error] of statuses) {
    const view = stillView(rig, { on: true, status, error, prefs: { ...DEFAULT_PREFS, gamutWarning: true, profile: "user:gone" } });
    render(<ProofPanel view={view} library={library} />);
    await act(() => new Promise((done) => setTimeout(done, WAIT_DELAY_MS + 10)));
    cleanup();
  }

  const added = await library.add(printer("Pearl"), "Pearl.icc");
  if (!added.ok) throw new Error(added.error);
  rig.picks.push(new File([new Uint8Array(300)], "junk.icc"));
  render(<ProofPanel view={stillView(rig, { prefs: { ...DEFAULT_PREFS, profile: added.entry.id } })} library={library} />);
  fireEvent.click(screen.getByText("Add profile…"));
  await waitFor(() => expect(rig.alerts).toHaveLength(1));
  fireEvent.click(screen.getByText("Remove"));
  await waitFor(() => expect(rig.confirms).toHaveLength(1));
  for (const k of rig.asked) keys.add(k);
  return keys;
}

describe("Soft Proofing in other languages", () => {
  it("declares the languages it ships, and needs the Safelight that reads them", () => {
    const files = readdirSync(LOCALES).map((f) => f.replace(/\.json$/, "")).sort();
    expect([...manifest.languages.available].sort()).toEqual(files);
    expect(manifest.minAppVersion).toBe("3.2.11");
  });

  it("translates every key it shows, in every language, with the same placeholders", async () => {
    const keys = [...(await shownKeys())].sort();
    for (const code of manifest.languages.available) {
      const table = locale(code);
      expect(keys.filter((k) => !(k in table)), `${code} is missing`).toEqual([]);
      expect(Object.keys(table).filter((k) => !keys.includes(k)), `${code} has unused`).toEqual([]);
      for (const k of keys) expect(placeholders(table[k]), `${code} ${k}`).toEqual(placeholders(k));
    }
  });

  it("labels the panel in the language in use, and keeps the profile's own name", async () => {
    const de = locale("de");
    const rig = fakeApi({ language: "de", messages: de });
    initRuntime(rig.api);
    const library = new ProfileLibrary(rig.api.settings, memoryBytes());
    const added = await library.add(printer("Pearl"), "Pearl.icc");
    if (!added.ok) throw new Error(added.error);
    rig.api.settings.set(PREF_KEYS.profile, added.entry.id);
    render(<ProofPanel view={stillView(rig, { prefs: { ...DEFAULT_PREFS, profile: added.entry.id } })} library={library} />);
    screen.getByRole("checkbox", { name: de["Show soft proof"] });
    const profile = screen.getByRole("combobox", { name: de.Profile });
    expect(profile.title.startsWith(`Pearl\n${de.Printer} · `)).toBe(true);
    expect(profile.querySelector("optgroup:last-of-type")?.getAttribute("label")).toBe(de["Printers and papers"]);
    fireEvent.click(screen.getByText(de.Remove));
    await waitFor(() => expect(rig.confirms).toHaveLength(1));
    expect(rig.confirms[0].title).toBe(de["Remove {name}?"].replace("{name}", "Pearl"));
  });

  it("warns of the double proof in the language in use", () => {
    const fr = locale("fr");
    const rig = fakeApi({ language: "fr", messages: fr });
    activate(rig.api, memoryBytes());
    rig.develop.setState({ proof: true });
    rig.keys[0].handler();
    expect(rig.notices.map((n) => n.options.message)).toEqual([
      fr["Safelight's export colour space proof is on too, so the photo is proofed twice. Turn it off with Proof in the status bar."],
    ]);
  });
});
