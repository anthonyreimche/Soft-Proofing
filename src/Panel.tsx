// The Develop panel: show the proof, choose the profile and how to proof
// with it, the gamut warning, and adding or removing profiles of your own.

import { DEFAULT_PROFILE_ID } from "./builtins";
import { INTENT, type Intent } from "./icc/transform";
import type { IccProfile } from "./icc/profile";
import { ADD_ERROR, type ProfileEntry, type ProfileGroup, type ProfileLibrary, type Unavailable } from "./library";
import { INTENT_LABELS, PREF_KEYS, WARN_COLOURS, type WarnColour } from "./prefs";
import { React, api } from "./rt";
import type { SafelightAPI, SelectGroup } from "./safelight";
import type { Status, View } from "./view";

export const GROUP_TITLES: Readonly<Record<ProfileGroup, string>> = {
  screen: "Screens",
  print: "Printers and papers",
  other: "Other",
};

export const CLASS_LABELS: Readonly<Record<IccProfile["deviceClass"], string>> = {
  prtr: "Printer",
  mntr: "Display",
  spac: "Colour space",
  scnr: "Input",
  link: "Device link",
  abst: "Abstract",
  nmcl: "Named colour",
};

const STATUS_NOTES: Partial<Record<Status, string>> = {
  missing: "The profile chosen isn't available any more. Choose another.",
};

const WAIT_LABELS: Partial<Record<Status, string>> = {
  loading: "Reading the profile",
  preparing: "Preparing the proof",
};

const MISSING_LABEL = "Removed profile";

type Translate = ReturnType<SafelightAPI["i18n"]["useT"]>;

export function describeProfile(profile: IccProfile, t: Translate): string {
  return `${t(CLASS_LABELS[profile.deviceClass])} · ${profile.colourSpace} · ICC ${profile.version.toFixed(1)}`;
}

export const UNAVAILABLE_LABELS: Readonly<Record<Unavailable["reason"], string>> = {
  loading: "{name} (loading…)",
  unreadable: "{name} (can't be read)",
};

const unavailableLabel = (u: Unavailable, t: Translate) => t(UNAVAILABLE_LABELS[u.reason], { name: u.label });

/** The Select cuts a long name off behind its group's title, so the tooltip
 *  carries it whole. Built-in names are short enough to need none. */
function profileTitle(selected: ProfileEntry | undefined, unavailable: Unavailable | undefined, t: Translate): string | undefined {
  if (selected?.user) return `${selected.label}
${describeProfile(selected.profile, t)}`;
  return unavailable ? unavailableLabel(unavailable, t) : undefined;
}

function profileGroups(entries: readonly ProfileEntry[], unavailable: readonly Unavailable[], selected: string, t: Translate): SelectGroup[] {
  const groups = (Object.keys(GROUP_TITLES) as ProfileGroup[])
    .map((group) => ({
      title: t(GROUP_TITLES[group]),
      items: entries.filter((e) => e.group === group).map((e) => ({ value: e.id, label: e.label })),
    }))
    .filter((g) => g.items.length > 0);
  const notAvailable = unavailable.map((u) => ({ value: u.id, label: unavailableLabel(u, t) }));
  const known = entries.some((e) => e.id === selected) || unavailable.some((u) => u.id === selected);
  if (!known) notAvailable.push({ value: selected, label: t(MISSING_LABEL) });
  if (notAvailable.length > 0) groups.push({ title: t("Not available"), items: notAvailable });
  return groups;
}

function useLibrary(library: ProfileLibrary): { entries: readonly ProfileEntry[]; unavailable: readonly Unavailable[] } {
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => library.subscribe(redraw), [library]);
  return { entries: library.entries(), unavailable: library.unavailable() };
}

export function ProofPanel({ view, library }: { view: View; library: ProfileLibrary }) {
  const { Toggle, Select, Field, Stack, Row, Button, LoadingDots, Text, useDelayedFlag, alertDialog, confirmDialog } = api.ui;
  const { entries, unavailable } = useLibrary(library);
  const t = api.i18n.useT();
  const on = view.store((s) => s.on);
  const prefs = view.store((s) => s.prefs);
  const status = view.store((s) => s.status);
  const error = view.store((s) => s.error);
  const selected = entries.find((e) => e.id === prefs.profile);
  // A profile of the person's own, or one listed that can't be read: either can go.
  const removable =
    (selected?.user ? selected : null) ?? unavailable.find((u) => u.id === prefs.profile && u.reason === "unreadable") ?? null;
  const set = (key: keyof typeof PREF_KEYS, value: unknown) => api.settings.set(PREF_KEYS[key], value);
  const waitLabel = on ? WAIT_LABELS[status] : undefined;
  const showWait = useDelayedFlag(waitLabel !== undefined);

  async function add() {
    const file = await api.presets.pickFile(".icc,.icm");
    if (!file) return;
    const bytes = await file
      .arrayBuffer()
      .then((b) => new Uint8Array(b))
      .catch(() => null);
    const added = bytes ? await library.add(bytes, file.name) : ({ ok: false, error: ADD_ERROR.unreadable } as const);
    if (!added.ok) {
      await alertDialog({ title: t("Couldn't add this profile"), message: t(added.error) });
      return;
    }
    set("profile", added.entry.id);
  }

  async function remove() {
    if (!removable) return;
    const sure = await confirmDialog({
      title: t("Remove {name}?", { name: removable.label }),
      message: t("Safelight forgets this profile. The file you added it from isn't touched."),
      confirmLabel: t("Remove"),
      variant: "danger",
    });
    if (!sure) return;
    set("profile", DEFAULT_PROFILE_ID);
    await library.remove(removable.id);
  }

  const failedNote = error === null ? t("Couldn't prepare the proof: unknown error") : t("Couldn't prepare the proof: {error}", { error });
  const note = STATUS_NOTES[status];
  const statusNote = status === "failed" ? failedNote : note && t(note);

  return (
    <div style={{ padding: 12 }}>
      <Stack gap={8}>
        <Toggle label={t("Show soft proof")} ariaLabel={t("Show soft proof")} checked={on} onChange={() => view.store.getState().toggle()} />
        <Field label={t("Profile")}>
          <Select
            value={prefs.profile}
            title={profileTitle(selected, unavailable.find((u) => u.id === prefs.profile), t)}
            groups={profileGroups(entries, unavailable, prefs.profile, t)}
            ariaLabel={t("Profile")}
            onChange={(id) => set("profile", id)}
          />
        </Field>
        <Row gap={6}>
          <Button variant="secondary" onClick={() => void add()} title={t("Add an ICC profile (.icc or .icm) for a printer and paper, or a screen")}>
            {t("Add profile…")}
          </Button>
          {removable ? (
            <Button variant="ghost" onClick={() => void remove()}>
              {t("Remove")}
            </Button>
          ) : null}
        </Row>
        <Field label={t("Rendering intent")}>
          <Select
            value={String(prefs.intent)}
            ariaLabel={t("Rendering intent")}
            options={Object.values(INTENT).map((i) => ({ value: String(i), label: t(INTENT_LABELS[i]) }))}
            onChange={(v) => set("intent", Number(v) as Intent)}
          />
        </Field>
        {prefs.intent !== INTENT.absolute ? (
          <Toggle
            label={t("Black point compensation")}
            ariaLabel={t("Black point compensation")}
            checked={prefs.blackPointCompensation}
            onChange={(v) => set("blackPointCompensation", v)}
          />
        ) : null}
        <Toggle label={t("Simulate paper and ink")} ariaLabel={t("Simulate paper and ink")} checked={prefs.simulatePaper} onChange={(v) => set("simulatePaper", v)} />
        <Toggle label={t("Gamut warning")} ariaLabel={t("Gamut warning")} checked={prefs.gamutWarning} onChange={(v) => set("gamutWarning", v)} />
        {prefs.gamutWarning ? (
          <Field label={t("Warning colour")}>
            <Select
              value={prefs.warnColour}
              ariaLabel={t("Gamut warning colour")}
              options={(Object.keys(WARN_COLOURS) as WarnColour[]).map((value) => ({ value, label: t(WARN_COLOURS[value].label) }))}
              onChange={(v) => set("warnColour", v)}
            />
          </Field>
        ) : null}
        {showWait && waitLabel ? (
          <Text tone="muted">
            <LoadingDots label={t(waitLabel)} />
          </Text>
        ) : null}
        {on && statusNote ? <Text tone={status === "failed" ? "primary" : "muted"}>{statusNote}</Text> : null}
      </Stack>
    </div>
  );
}
