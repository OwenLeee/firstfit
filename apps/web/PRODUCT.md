# Product

## Platform

web

## Users

- **Lab technicians and customer-service staff** at a dental lab work on desktop all day. They review incoming cases, read the QC result on the 3D scan, settle prescription (Rx) questions, edit and send messages to dentists, and track each case.
- **Lab managers** approve the policies that let some messages go out automatically, and they watch the case queue and the guarantee status.
- **Dentists** open a one-time link on their phone, usually chairside or between patients. They have seconds to decide: rescan now while the patient is still in the chair, proceed with the scan as it is, or ask the lab to call.

Both surfaces matter equally: the lab desktop tool and the dentist's phone page share one design system.

## Product Purpose

FirstFit checks a crown preparation scan for occlusal clearance as soon as it arrives. If the clearance is too thin for the prescribed material, it gets the dentist's decision before any design work starts. The goal is fewer remakes. The scan is caught while the patient can still be rescanned, and the lab and the dentist share an evidence trail of what was measured, what was asked and what was decided.

Success means a lab sees a flagged case within seconds, the dentist answers within minutes, and a passed case carries a clearance guarantee.

## Positioning

The guarantee is backed by measurement, not goodwill. Clearance is computed on the real scan geometry, and the minimum point is pinned on a 3D heatmap. The dentist decides on that evidence. Each step is recorded in a tamper-evident, hash-chained log, and the guarantee covers occlusal clearance only, never the whole fit.

## Operating Context

- Cases arrive from a portal: a preparation scan, an opposing arch, and an Rx with structured fields and free-text notes.
- QC computes the clearance per tooth against the minimum thickness for the material: zirconia, lithium disilicate (e.max), PFM or full metal.
- Rx extraction reads the notes, and the lab confirms the material, tooth or shade when the notes and the form disagree.
- Flagged cases follow one of two paths:
  - Cases covered by an approved policy get an automatic message.
  - All other cases get an AI draft that a technician reviews and sends.
- The dentist page offers exactly three options: Rescan now, Proceed as is, Call me. Each option states its consequence for the guarantee.
- Case statuses include: Received, QC running, Rx review, QC passed, QC flagged, Pending review, Awaiting decision, On hold, Follow-up, Ready for design. Guarantee statuses include: Eligible, Pending Rx, Excluded.
- The lab sees status changes live, without reloading.

## Capabilities and Constraints

- English only.
- Stack: React 19, Vite, react-three-fiber for the 3D viewer, and plain CSS in `src/index.css`. There is no UI component library.
- The 3D heatmap shows clearance per vertex, with a threshold slider and a pin on the minimum point.
- Use the terms "guarantee status" and "decision". Never use "fault".
- The guarantee covers insufficient occlusal clearance only.
- The dentist page must never open the lab's live-update stream.

## Brand Commitments

The name is FirstFit. There is no logo, colour or typeface yet. The voice is plain and clinical: short sentences, measured numbers with units, and no hype.

## Evidence on Hand

- Real intraoral scans from the Bits2Bites dataset, used for the seeded cases. Credit the dataset wherever its imagery is shown.
- Measured performance on local runs:
  - a new case appears in about 2 s
  - the notification goes out about 0.015 s after a flag
  - a dentist's tap reaches the lab in about 1 s
  - live Rx eval: 100% material accuracy and 0 wrong-but-confident results
- There are no customer testimonials, logos or pilot results. Do not invent any.

## Product Principles

1. Evidence first: every claim on screen points at a measurement, a quote from the Rx or a logged event.
2. Seconds for the dentist: one decision, three clear options, each with its consequence stated.
3. Calm under load: technicians scan many cases a day, so status must be readable at a glance and only exceptions should draw attention.
4. Honest automation: always show whether a person or a policy sent a message, and what the AI was unsure about.

## Accessibility & Inclusion

WCAG 2.2 AA throughout: contrast, full keyboard operation and visible focus states. The clearance heatmap and all status signals must not rely on red and green alone, so they stay readable for colour-blind users.
