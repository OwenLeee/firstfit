# Product

## Platform

web

## Users

- **Lab technicians and customer-service staff** at a dental lab work on desktop all day. They review incoming cases, read the QC result on the 3D scan, settle prescription (Rx) questions, edit and send messages to dentists, record follow-up calls, ship cases and log remakes.
- **Lab managers** decide which policies let some messages go out automatically, and they watch the case queue, the guarantee status and each dentist's page. Approving a policy happens outside the app; the app shows who approved it and turns it on or off.
- **Dentists** open a one-time link on their phone, usually chairside or between patients. They have seconds to decide: rescan now while the patient is still in the chair, proceed with the scan as it is, or ask the lab to call.

Both surfaces matter equally: the lab desktop tool and the dentist's phone page share one design system.

## Product Purpose

FirstFit checks a crown preparation scan for occlusal clearance as soon as it arrives. If the clearance is too thin for the prescribed material, it gets the dentist's decision before any design work starts. The goal is fewer remakes. The scan is caught while the patient can still be rescanned, and the lab and the dentist share an evidence trail of what was measured, what was asked and what was decided.

Success means a lab sees a flagged case within seconds, the dentist answers within minutes, and a passed case carries a clearance guarantee.

## Positioning

The guarantee is backed by measurement, not goodwill. Clearance is computed on the real scan geometry, and the minimum point is pinned on a 3D heatmap. The dentist decides on that evidence. Each step is recorded in a tamper-evident, hash-chained log, and the guarantee covers occlusal clearance only, never the whole fit.

## Operating Context

- Cases arrive from a scanner portal, simulated today: a preparation scan, an opposing arch, and an Rx with structured fields and free-text notes.
- QC computes the clearance per tooth against the minimum thickness for the material: zirconia, lithium disilicate (e.max), PFM or full metal.
- Rx extraction reads the notes, and the lab confirms the material, tooth or shade when the notes and the form disagree.
- Flagged cases follow one of two paths:
  - Cases covered by an approved policy get an automatic message from a fixed template.
  - All other cases get an AI draft that a technician reviews and sends.
- The dentist's link is shown in the lab UI for the lab to pass on. Sending it by email or text message is not built.
- The dentist page offers exactly three options: Rescan now, Proceed as is, Call me. Each option says what happens next, and Proceed as is says the guarantee will not apply.
- When a shipped crown comes back, the lab logs a remake. The app shows the original evidence and suggests an outcome from the lab's policy; a person records the decision.
- Each dentist has a page with first-time pass, rescan and remake rates and two labelled estimates. The history behind it is synthetic.
- Case statuses: Received, QC running, Rx review, QC passed, QC flagged, Pending review, Awaiting decision, On hold, Follow up, Ready for design, Shipped, Remake review, Remake in progress. Guarantee statuses: Eligible (shown as "FirstFit Guaranteed"), Pending Rx, Excluded, or none yet.
- The lab sees status changes live, without reloading.

## Capabilities and Constraints

- English only.
- Stack: React 19, Vite, react-three-fiber for the 3D viewer, and plain CSS in `src/index.css`. There is no UI component library.
- The 3D heatmap shows clearance per vertex, with a threshold slider and a pin on the minimum point.
- Use the terms "guarantee status" and "decision". Never use "fault".
- The guarantee covers insufficient occlusal clearance only.
- The dentist page must never open the lab's live-update stream.

## Brand Commitments

- **Name and mark:** FirstFit, set as a wordmark in wide, heavy Archivo beside a small crosshair mark in the lab's top bar. There is no separate logo file or favicon.
- **Typeface:** Archivo Variable for everything, and the system monospace face for case ids, hashes and the dentist link only.
- **Colour:** black ink on white sheets over a grey desk. Teal, vermilion and plum are kept for pass, flag and hold, and brass marks what the lab requires, the threshold control, keyboard focus, highlighted Rx text, the "AI" chip and notices.

[DESIGN.md](DESIGN.md) describes the full system, and the values are the `--ff-` properties in `src/index.css`.

The voice is plain and clinical: short sentences, measured numbers with units, and no hype.

## Evidence on Hand

- One real intra-oral scan pair from the Bits2Bites dataset, with a simulated crown preparation, used for the live demo cases and the shipped walkthrough case when it has been downloaded; otherwise the seed uses a generated stand-in. Credit the dataset wherever its imagery is shown.
- About 2,000 generated cases behind the dentist pages, marked synthetic on screen. They are not evidence of real results.
- Committed evals ([docs/evals.md](../../docs/evals.md)): in the live Rx run of 30 cases, material accuracy was 1.0 with no wrong-but-confident result.
- There are no customer testimonials, logos or pilot results. Do not invent any.

## Product Principles

1. Evidence first: every claim on screen points at a measurement, a quote from the Rx or a logged event.
2. Seconds for the dentist: one decision, three clear options, each with its consequence stated.
3. Calm under load: technicians scan many cases a day, so status must be readable at a glance and only exceptions should draw attention.
4. Honest automation: always show whether a person or a policy sent a message, and what the AI was unsure about.

## Accessibility & Inclusion

WCAG 2.2 AA throughout: contrast, full keyboard operation and visible focus states. The clearance heatmap and all status signals must not rely on red and green alone, so they stay readable for colour-blind users.
