import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaseDetail } from "../api";
import { CaseTimeline } from "./CaseTimeline";

type Steps = CaseDetail["timeline"];

const rescanned: Steps = [
  {
    key: "scan-submitted",
    label: "Scan submitted",
    at: "2026-12-17T10:00:00.000Z",
  },
  { key: "ingested", label: "Ingested", at: "2026-12-17T10:00:05.000Z" },
  {
    key: "qc-done-3",
    label: "QC done",
    at: "2026-12-17T10:01:00.000Z",
    runNumber: 1,
  },
  {
    key: "notified-4",
    label: "Dentist notified",
    at: "2026-12-17T10:01:03.000Z",
    runNumber: 1,
  },
  {
    key: "decided-5",
    label: "Decided",
    at: "2026-12-17T10:02:00.000Z",
    runNumber: 1,
  },
  {
    key: "rescan-6",
    label: "Rescan received",
    at: "2026-12-17T10:30:00.000Z",
    runNumber: 2,
  },
  {
    key: "qc-done-7",
    label: "QC done (rescan)",
    at: "2026-12-17T10:31:00.000Z",
    runNumber: 2,
  },
  { key: "notified-2", label: "Dentist notified", at: null, runNumber: 2 },
  { key: "decided-2", label: "Decided", at: null, runNumber: 2 },
];

describe("CaseTimeline", () => {
  it("lists every step in the order given, each with its own elapsed time", () => {
    const html = renderToStaticMarkup(<CaseTimeline timeline={rescanned} />);
    const labels = [
      "Scan submitted",
      "Ingested",
      "QC done",
      "Dentist notified",
      "Decided",
      "Rescan received",
      "QC done (rescan)",
    ];
    const positions = labels.map((l) => html.indexOf(`<strong>${l}</strong>`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html).toContain('QC done</strong><span class="muted"> · 1 min 0 s');
    expect(html).toContain(
      'QC done (rescan)</strong><span class="muted"> · 31 min 0 s',
    );
  });

  it("shows steps the current run has not reached as waiting", () => {
    const html = renderToStaticMarkup(<CaseTimeline timeline={rescanned} />);
    expect(html.match(/ · waiting/g)).toHaveLength(2);
    expect(html).toContain('class="pending"><strong>Decided</strong>');
    expect(html).toContain('class="done"><strong>Decided</strong>');
    expect(html).toContain("since scan");
  });

  it("keeps an Rx confirm after the notification it followed", () => {
    const timeline: Steps = [
      ...rescanned.slice(0, 4),
      {
        key: "rx-confirmed-5",
        label: "Rx confirmed by Lab technician",
        at: "2026-12-17T10:01:30.000Z",
        runNumber: 1,
      },
      { key: "decided-2", label: "Decided", at: null, runNumber: 1 },
    ];
    const html = renderToStaticMarkup(<CaseTimeline timeline={timeline} />);
    const at = (l: string) => html.indexOf(`<strong>${l}</strong>`);
    expect(at("Dentist notified")).toBeLessThan(
      at("Rx confirmed by Lab technician"),
    );
    expect(at("Rx confirmed by Lab technician")).toBeLessThan(at("Decided"));
  });

  it("shows an Rx confirm as who confirmed it", () => {
    const timeline: Steps = [
      ...rescanned.slice(0, 3),
      {
        key: "rx-confirmed-4",
        label: "Rx confirmed by Lab technician",
        at: "2026-12-17T10:03:00.000Z",
        runNumber: 1,
      },
    ];
    const html = renderToStaticMarkup(<CaseTimeline timeline={timeline} />);
    expect(html).toContain("Rx confirmed by Lab technician");
    expect(html).not.toContain("since scan");
  });
});
