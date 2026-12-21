---
name: FirstFit
description: Occlusal clearance inspection for crown preparation scans, read as a measured report.
colors:
  desk: "#e3e5e8"
  sheet: "#ffffff"
  sheet-alt: "#f4f5f7"
  ink: "#0a0a0a"
  ink-2: "#383a3f"
  ink-3: "#5d6068"
  rule: "#d4d7dc"
  rule-faint: "#ebedf0"
  rule-strong: "#8e929a"
  grid-minor: "#eef0f3"
  grid-major: "#dadde2"
  brass: "#8a5f0a"
  brass-deep: "#6b4905"
  brass-tint: "#f2e4c4"
  brass-wash: "#faf4e5"
  pass: "#0d5c70"
  pass-wash: "#e7f0f2"
  flag: "#b3361a"
  flag-wash: "#fbede8"
  hold: "#5a2e6e"
  heat-thin: "#9a3a1c"
  heat-below: "#e39270"
  heat-margin: "#f3e6c6"
  heat-clear: "#e4eef0"
  heat-thick: "#9dbdc7"
  heat-outside: "#c9c9c4"
typography:
  hero:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 700
    lineHeight: 0.86
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 650
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  reading:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 620
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  title:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 650
    letterSpacing: "-0.01em"
  lead:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
  body:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.25
  caption:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  verdict:
    fontFamily: "Archivo Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 760
    lineHeight: 1.2
    letterSpacing: "0.1em"
    fontVariation: "'wdth' 88"
  mono:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.92em"
    letterSpacing: "0"
rounded:
  stamp: "2px"
  control: "3px"
  sheet: "8px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "24px"
  s-6: "32px"
  s-7: "48px"
  s-8: "64px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.sheet-alt}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "40px"
  button-small:
    padding: "0 12px"
    height: "32px"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
    height: "40px"
  status-stamp:
    backgroundColor: "{colors.sheet}"
    typography: "{typography.label}"
    rounded: "{rounded.stamp}"
    padding: "3px 8px 3px 6px"
  verdict-stamp:
    backgroundColor: "{colors.sheet}"
    typography: "{typography.verdict}"
    rounded: "{rounded.stamp}"
    padding: "4px 10px 4px 8px"
  tab:
    textColor: "{colors.ink-3}"
    typography: "{typography.label}"
    padding: "12px 0"
    height: "44px"
  tab-selected:
    textColor: "{colors.ink}"
  decision-option:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    padding: "14px 16px"
    height: "56px"
  decision-option-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
    padding: "18px 16px"
---

# Design System: FirstFit

## Overview

**Creative North Star: "The Inspection Report"**

Every screen is a printed quality-control sheet laid on a grey desk. The lab desktop is a register of cases and a report sheet per case; the dentist's phone page is a one-page slip torn from that report. Paper-white sheets, black ink, hairline rules and a measurement grid carry the whole interface. Colour is rationed: it appears only where a measurement fails, passes or stops the work, and every coloured mark also carries a word and a shape.

The numbers are the heroes. The minimum clearance is set very large in tabular figures with its unit small and grey beside it, and a tolerance ruler from 0 to 2.0 mm sits under it so the reading is never a bare figure. A single warm brass accent marks what the lab requires: the required-minimum tick, the threshold slider, highlighted source text and the keyboard focus ring.

The system rejects dashboard chrome: no tinted card grids, no gradient panels, no traffic-light colour used on its own, no decorative illustration. Structure comes from rules and type weight, not from boxes and shadows.

**Key Characteristics:**
- Paper sheet on a desk, with one soft shadow under the sheet and nowhere else.
- Black ink with three grey steps; colour reserved for verdicts and the heatmap.
- Every status is a word plus a shape plus an ink.
- Measurements in tabular figures, always with units, always against a ruler or a requirement.
- One brass accent for requirements, the threshold control and focus.

## Colors

A cool paper-and-ink neutral set, one brass accent, three verdict inks and a diverging clearance scale.

### Primary
- **Report Ink** (#0a0a0a): body text, heavy section rules, the primary button fill, the heatmap pin and its leader line.
- **Inspector's Brass** (#8a5f0a): required-minimum ticks on rulers and the legend, the threshold slider thumb, focus outlines, caret colour. **Brass Deep** (#6b4905) for brass text such as the "AI" source chip and for the thumb's edge. **Brass Tint** (#f2e4c4) is the highlighter on quoted Rx text, the tolerance range fill and text selection. **Brass Wash** (#faf4e5) fills notices and the Rx confirmation panel.

### Verdict inks
- **Pass Teal** (#0d5c70): QC passed, the guarantee mark, the live connection dot, "verified" chain text. Wash (#e7f0f2) only as the halo of the live dot.
- **Flag Vermilion** (#b3361a): QC flagged, negative deviations, errors, the short pointer on a ruler. Wash (#fbede8) under hatching and in the QC error banner.
- **Hold Plum** (#5a2e6e): on-hold status and the hold verdict only.

### Neutral
- **Desk Grey** (#e3e5e8): the page behind the sheet.
- **Sheet White** (#ffffff) and **Sheet Alt** (#f4f5f7): the sheet, and its hover and inset areas.
- **Ink 2** (#383a3f) and **Ink 3** (#5d6068, 6.3:1 on white): secondary text, labels, captions and units.
- **Rule** (#d4d7dc), **Rule Faint** (#ebedf0), **Rule Strong** (#8e929a, 3:1 on white for input borders).
- **Grid Minor** (#eef0f3) and **Grid Major** (#dadde2): the 12 px and 60 px measurement grid behind the 3D scan.

### Clearance heatmap scale
A diverging scale that stays apart for red-green colour-blind readers: **Thin** (#9a3a1c) to **Below** (#e39270) under the required minimum, **Margin Sand** (#f3e6c6) for the first 0.15 mm above it, **Clear** (#e4eef0) to **Thick** (#9dbdc7) beyond, and **Outside** (#c9c9c4) for geometry outside the region of interest. The CSS properties and the viewer's vertex colours carry the same values and must change together.

### Named Rules
**The Word, Shape, Ink Rule.** No status or verdict is ever told by colour alone. Pass is a circle, flag a triangle, hold an octagon, and every neutral status has its own outlined mark; below-minimum clearance is hatched as well as coloured.

**The Rationed Colour Rule.** Only flag, pass and hold carry verdict colour. Received, Rx review, awaiting decision, ready for design and the rest are neutral ink stamps told apart by shape. If a screen has colour that is not a verdict, the heatmap or brass, it is drift.

**The Brass Means Required Rule.** Brass marks what the lab requires or what the user is adjusting, and the focus ring. It is never a decorative highlight or a second brand colour.

## Typography

**Sans:** Archivo Variable (width axis loaded), with ui-sans-serif and system-ui fallbacks. A grotesque with a usable width axis: wide and heavy for the wordmark, condensed and tracked for verdict stamps, normal width everywhere else.
**Mono:** ui-monospace, SF Mono, Menlo, Consolas. Case ids, hashes and the dentist link only.

Tabular figures are set on the body, so every number in a table or reading lines up.

### Hierarchy
- **Hero** (700, 4.5rem, line-height 0.86, -0.04em): the single minimum-clearance reading on the report. The dentist slip uses the same size at 680 weight and 0.9 line-height. The unit beside it is 1.5rem in Ink 2.
- **Headline** (650, 2rem, 1.1, -0.02em): page titles and the report title. The dentist slip headline is 1.375rem at 650.
- **Reading** (620, 1.625rem, line-height 1, -0.02em): the clearance value in each register row, unit at 0.62em in Ink 3.
- **Title** (650, 1.25rem, -0.01em): section heads, always over a 1 px ink rule.
- **Lead** (600, 1.125rem): field values in the report header and the threshold readout.
- **Body** (400, 1rem, 1.5): running text; measure capped at 68ch in page intros.
- **Label** (600, 0.875rem): buttons, table headers, stamps, legends.
- **Caption** (400, 0.8125rem, Ink 3): field names, ruler scales, figure captions.
- **Verdict** (760, 0.875rem, 0.1em tracking, width 88%, uppercase): PASS, FLAG and HOLD stamps only.
- **Wordmark** (760, 1.1875rem, width 112%, -0.02em): the FirstFit name in the top bar only.

### Named Rules
**The Unit Is Smaller Rule.** A measured value is always followed by its unit, set smaller and lighter than the figure (0.62em in Ink 3 in rows, 1.5rem in Ink 2 next to a hero).

## Layout

The lab tool is one sheet, at most 1440 px wide, centred on the desk with 32 px side gutters and 24 px top margin. A 60 px top bar sits on the sheet behind a hairline. Pages pad 48 px top, 32 px sides and 64 px bottom.

The case report is a three-column grid (400 : 380 : 452) with areas for the scan drawing, the measurement and the decision, then the prescription and timeline, then the full-width event log; 64 px between rows, 32 px between columns. At 1200 px it becomes two columns, at 900 px one column with the measurement first, and at 640 px the sheet goes full bleed with no radius or shadow, the case register turns into one card row per case, and buttons grow to 44 px tall.

Spacing follows a 4 pt rhythm (4, 8, 12, 16, 24, 32, 48, 64 px). Tables are dense: 12 px header padding, 16 px row padding, hairline row rules, first and last columns flush to the sheet edge.

## Elevation & Depth

Flat with one exception. The sheet sits on the desk with a soft two-part shadow; everything on the sheet is separated by rules and tone, never by lift.

**Shadow Vocabulary:**
- Sheet (`0 1px 2px rgb(16 20 28 / 6%), 0 14px 36px -14px rgb(16 20 28 / 22%)`): the page sheet only. Removed on phones.
- Tooltip (`0 6px 16px -6px rgb(16 20 28 / 35%)`): the dark Rx tooltip.
- Slider thumb (`0 1px 2px rgb(0 0 0 / 25%)` plus a 1 px brass-deep ring): the threshold thumb.

Underlines drawn as inset shadows mark selection: 2 px ink under the current nav item, 3 px ink under the selected tab.

## Shapes

Edges are nearly square. Stamps, swatches, checkboxes and highlighted text use 2 px corners; buttons, inputs, notices and quoted panels use 3 px; only the sheet itself uses 8 px. Circles appear only for numbered balloons, the live dot and radio marks.

Rules do the structural work: a 2 px ink rule opens the report header, 1 px ink rules sit under section heads and tabs, hairlines (#d4d7dc) separate rows and fields. The large verdict stamp is double-ruled and turned -2.5 degrees, like an inked rubber stamp on the report; this rotation belongs to that one stamp.

## Components

### Buttons
Solid, square-cornered, plainly labelled.
- **Secondary (default):** white with a 1 px ink border, ink label at 600, 40 px tall, 16 px side padding, 3 px radius. Hover Sheet Alt, active Rule Faint.
- **Primary:** ink fill, white label. Hover #26282c.
- **Quiet:** no border or fill, Ink 2 label; hover Sheet Alt with ink label.
- **Small:** 32 px tall, 12 px padding.
- **Disabled:** hairline border, Ink 3 label on Sheet Alt, not-allowed cursor.
- **Focus:** 2 px brass outline, 2 px offset, on every interactive element.

### Inputs
White, 1 px Rule Strong border, 3 px radius, 40 px minimum height, 8 px by 12 px padding. Hover darkens the border to Ink 2; focus turns border and outline brass. Checkboxes and radios are 18 px with ink accent colour.

### Status stamp
A word with its shape mark in a 1.5 px outlined box, 2 px radius, white fill, label type. Tone comes from the status: pass teal, flag vermilion, hold plum, everything else Ink 2. Statuses still in progress (received, QC running) use a dashed border.

### Verdict stamp
PASS, FLAG or HOLD in condensed, tracked capitals with a 2 px border. The large variant (1.375rem) adds an inner white gap and a second 1 px rule and is rotated -2.5 degrees; it appears once, at the head of a report.

### Guarantee mark
Word plus a 16 px shape, no box: seal in pass teal for guaranteed, dashed clock in Ink 2 for pending, struck circle in Ink 3 for excluded.

### Tolerance ruler
A 22 px SVG ruler from 0 to 2.0 mm: ink axis, Ink 3 ticks, brass tick at the required minimum (dashed for a maximum), brass-tint range, vermilion hatching under the minimum, and an ink pointer at the reading that turns vermilion when short. It appears in every register row, in the report measurement and on the dentist slip.

### Scan drawing and heatmap
The 3D scan sits on the measurement grid inside a hairline frame. The minimum point carries a numbered 28 px ink balloon on a 45-degree leader with the value beside it. Under it, the threshold control: a 2 px ink track with a brass thumb (16 by 28 px), the clearance legend bar with hatching to the left of a brass line, and a key of swatches.

### Register
The case list is a table, not cards: mono case ids, status stamps, guarantee marks, a reading cell with value and ruler, and right-aligned times. The whole row is the link; hover fills Sheet Alt and underlines the id.

### Tabs and navigation
Text tabs in Ink 3 at 600, 44 px tall, with a 3 px ink underline on the selected tab over a 1 px ink rule. Top-bar links in Ink 2 with a 2 px ink underline for the current page.

### Rx quotation
Free-text notes quoted as written at 1.1875rem, with extracted terms highlighted in Brass Tint and a dotted brass underline where a tooltip explains them. Source chips after each field: "AI" in brass deep, "Field" in Ink 3, technician confirmation in pass teal.

### Decision options (dentist slip)
Full-width buttons, at least 56 px tall, 6 px radius, title at 1.1875rem and 680 with a line icon on the right, consequence in Ink 2 below. The recommended option is filled ink with white text. Exactly three options, each stating its consequence for the guarantee.

### Event log
A full-width table with mono hashes and a teal "Chain verified" line in the section head.

## Do's and Don'ts

### Do:
- **Do** pair every status colour with a word and a shape mark, using the existing glyph set on its 16 px grid.
- **Do** show every measurement with its unit and against its requirement or the 0 to 2.0 mm ruler.
- **Do** keep colour for flag (#b3361a), pass (#0d5c70), hold (#5a2e6e), the heatmap and brass (#8a5f0a); everything else is ink and grey.
- **Do** separate content with rules: 1 px ink under section heads, hairlines (#d4d7dc) between rows.
- **Do** read every colour, size and space from the `--ff-` custom properties in `src/index.css`.
- **Do** keep the heatmap CSS properties and the viewer's colour constants identical.
- **Do** show a 2 px brass focus outline on every interactive element and keep touch targets at least 44 px on phones.
- **Do** turn off transitions and animation under reduced motion; transitions are 0.2 s on colour and background with the shared ease.

### Don't:
- **Don't** add shadows to anything on the sheet; only the sheet, the tooltip and the slider thumb have one.
- **Don't** use brass as decoration or as a second brand colour.
- **Don't** colour a neutral status; tell neutral statuses apart by shape.
- **Don't** rely on red and green to separate pass from fail, on the heatmap or anywhere else.
- **Don't** round corners beyond 3 px inside the sheet, except the dentist decision options (6 px).
- **Don't** rotate anything except the large verdict stamp.
- **Don't** use the mono face for anything but case ids and hashes.
