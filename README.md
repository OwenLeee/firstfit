<p align="center"><img src="docs/readme/banner.png" width="100%" alt="FirstFit, a chairside scan check for dental labs: a 3D heatmap of a crown preparation with a pin at the tightest point, minimum clearance 0.60 mm against 1.00 mm needed for zirconia."></p>

<p align="center">
  <a href="docs/walkthrough.md">Walkthrough</a> · <a href="docs/architecture.md">Architecture</a> · <a href="docs/adr/">Decision records</a> · <a href="#run-it-locally">Run it locally</a>
</p>
<p align="center"><a href="https://github.com/OwenLeee/firstfit/actions/workflows/ci.yml"><img src="https://github.com/OwenLeee/firstfit/actions/workflows/ci.yml/badge.svg" alt="CI status"></a></p>

# FirstFit

FirstFit measures the room between a prepared tooth and the opposing tooth, straight from the intra-oral scan as soon as it arrives, and has the question for the dentist ready while a rescan is still easy. The dentist answers with one tap on a phone. Every status change, every message sent and every decision goes into an event log that can be verified later, so a remake months on is matched to what was actually measured and decided.

<p align="center"><img src="docs/readme/overview.gif" width="100%" alt="A 12-second loop of the lab's case page beside the dentist's phone page: the 3D view turns on a 0.60 mm flag, the dentist taps Rescan now, the phone thanks them and the lab page changes to On hold by itself. The rescan measures 1.20 mm: the lab page shows Pass, QC passed and FirstFit Guaranteed, and the phone says the new scan passed."></p>

## The problem

<p align="center"><img src="docs/readme/problem.png" width="100%" alt="Three cards. Found too late: a prep with too little clearance is usually noticed at the lab, days after the patient has left the chair. Every fix costs: by then the choices are a second visit for a rescan, a crown that is too thin, or a remake after it fails. No record of the choice: when a crown comes back, nobody can show what was measured, what the dentist was told and what they chose."></p>

## How it works

### 1. A scan arrives and is measured

The engine computes the distance from every vertex of the prepared tooth in the measured region to the opposing arch and checks the smallest value against the minimum for the material. The lab sees a 3D heatmap with a pin at the tightest point. For the zirconia crown on tooth 36 shown here, that is 0.60 mm against the 1.00 mm zirconia needs. The scan is real, but the preparation on it is simulated, and no dentist has checked the tooth numbering or the outline of the tooth.

<p align="center"><img src="docs/readme/step-1-measured.png" width="100%" alt="The lab's case page for Dr. A. Lee's zirconia crown on tooth 36: a 3D heatmap with a pin at the tightest point, minimum clearance 0.60 mm against 1.00 mm required, result Flag, status Awaiting decision. Beside it, the Decision section with the message recorded as auto-sent under policy #3 and its three options: Rescan now, Proceed as is, Call me."></p>

### 2. The prescription is read, and unclear ones wait for a person

A model reads the free-text notes and must quote the words it relied on. Code, not the model, decides the material and the threshold. When the form and the notes disagree, the case waits in Needs review, and nothing goes to the dentist until a technician sends it.

<p align="center"><img src="docs/readme/step-2-rx.png" width="100%" alt="A prescription whose form says lithium disilicate (e.max) while the notes say &quot;#36 zirc crown, shade A3&quot;, so the material is unresolved until a technician confirms it. Under it, the case list on the Needs review tab shows the case as Pending review. Beside them, a drafted message to the dentist that passed the guardrail, ready to edit and send."></p>

### 3. The dentist decides on a phone

Cases that match a policy the lab approved in advance are recorded as sent at once; the rest wait for a technician to review the drafted message. The link for the dentist is shown to the lab on the case page to pass on; sending it by email or text message is not built. The dentist opens the link, sees the measurement and what each option means, and taps one. The lab page updates live.

<p align="center"><img src="docs/readme/step-3-dentist.png" width="100%" alt="On the left, the lab's Decision section after the dentist answered: auto-sent under policy #3, Rescan now ticked, decided by the dentist. On the right, the phone-sized dentist page with the 0.60 mm measurement and the three options: Rescan now, Proceed as is, Call me."></p>

### 4. A rescan is checked the same way, and a pass is guaranteed

A passing rescan carries the "FirstFit Guaranteed" mark: the lab covers a remake caused by too little occlusal clearance on that tooth, and nothing wider. Choosing to proceed as is means that guarantee does not apply.

<p align="center"><img src="docs/readme/step-4-pass.png" width="100%" alt="The same case after the rescan: minimum clearance 1.20 mm against 1.00 mm required, result Pass, status QC passed, resolved by the rescan the dentist chose. The header shows the Pass stamp, and FirstFit Guaranteed appears under Guarantee status in Findings and guarantee."></p>

### 5. A remake is matched to the record

When a shipped crown comes back, the lab logs the reason. FirstFit shows the original scan, the dentist's decision with the hash recorded when the message was sent, and whether the log still verifies. It suggests an outcome from the lab's policy; a person makes the final decision, with a note when it differs from the suggestion.

<p align="center"><img src="docs/readme/step-5-remake.png" width="100%" alt="A remake logged for &quot;Too thin or perforated after adjustment&quot;. The suggestion is Charge per policy (50%), because the dentist chose Proceed as is after a 0.60 mm finding; the lab's decision is Waived as goodwill, marked as differing from the suggestion, beside the original heatmap, the dentist's decision with its recorded hash, and Chain verified."></p>

### 6. The lab sees the pattern for each dentist

Each dentist has a page with first-time pass, rescan and remake rates as counts, with rates adjusted for small samples, plus two dollar figures labelled as estimates with their formula and inputs. The history behind these pages is synthetic. The dentist list is never ordered by a rate, and nothing charges or notifies a dentist automatically.

<p align="center"><img src="docs/readme/step-6-dentist-page.png" width="100%" alt="Dr. A. Lee's page for the last 90 days: first-time pass, rescans and remakes as counts with adjusted rates, the median response time, then the flag mix by finding type and material. Below, two figures labelled Estimate, Remakes prevented by rescans and Guarantee cost, each with its formula and inputs."></p>

## What is inside

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/readme/inside-engine.png" width="100%" alt="Heatmap of the prepared tooth with the pin at 0.60 mm"><br><b>Clearance engine</b><br>Signed distance on the server with libigl, written as a GLB mesh with a per-vertex clearance value that the browser colours. <a href="docs/adr/0003-server-side-geometry.md">ADR 0003</a></td>
    <td width="50%" valign="top"><img src="docs/readme/inside-event-log.png" width="100%" alt="The event log of the passed case under Chain verified: seven status changes from Received to QC passed, each row with the previous hash and its own hash"><br><b>Hash-chained event log</b><br>Every status change is one event that carries the hash of the one before, and the case page checks the chain each time it loads. <a href="docs/adr/0001-state-machine-and-hash-chained-log.md">ADR 0001</a></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/readme/inside-model.png" width="100%" alt="Rx notes with the words the model relied on highlighted"><br><b>The model reads and writes, never decides</b><br>Rx extraction must quote its evidence, drafts must pass a rule-based guardrail or fall back to a template, and a mock mode runs everything without a model. <a href="docs/adr/0008-rx-extraction-trust-boundary.md">ADR 0008</a>, <a href="docs/adr/0006-llm-guardrail-fallback-and-mock-mode.md">ADR 0006</a></td>
    <td width="50%" valign="top"><img src="docs/readme/inside-approval.png" width="100%" alt="A drafted message that passed the guardrail, waiting for a technician"><br><b>Tiered approval</b><br>Cases that match a pre-approved policy are recorded as sent at once, from a fixed template; everything else waits for a technician. <a href="docs/adr/0007-tiered-approval.md">ADR 0007</a></td>
  </tr>
</table>

## Architecture

The web app, the API and the engine run as three local processes, with Postgres and MinIO in Docker. The numbered boxes are where steps 1, 2, 3 and 5 above start: the scan is sent from the scanner portal, the prescription is read in a background job, the dentist answers on the dentist page, and a remake is logged in the lab console.

<p align="center"><img src="docs/readme/architecture.png" width="100%" alt="The web app (scanner portal, lab console, dentist page) calls the NestJS API over REST and gets live updates over server-sent events. The API keeps the case state machine, the event log and the background jobs, stores data in PostgreSQL and scan files in MinIO, and calls the Python engine over HTTP for geometry and language tasks, which calls the Anthropic API only in live mode."></p>

More detail, the trust boundaries and what changes at larger scale are in [docs/architecture.md](docs/architecture.md); the reasons are in the [decision records](docs/adr/).

## Repository layout

```
firstfit/
├── apps/
│   ├── api/             NestJS API: cases, decisions, remakes, dentist metrics, jobs
│   └── web/             React app: scanner portal, lab console, dentist page
├── services/
│   └── engine/          Python engine: clearance geometry, Rx extraction, message drafts
├── packages/
│   └── contracts/       OpenAPI documents and the typed clients generated from them
├── tools/
│   └── readme-images/   Regenerates the images on this page
├── infra/               Database init script for the test database
├── data/                Notes on the scan data (the scans themselves are not in git)
└── docs/                Walkthrough, architecture, decision records, reference pages
```

## Run it locally

Needs Docker, Node 26, pnpm 12 and uv. Everything runs in mock mode with no API key.

```sh
cp .env.example .env
pnpm install && (cd services/engine && uv sync)

make up           # Postgres and MinIO
pnpm --filter api exec prisma migrate deploy   # create the tables
make dev-engine   # terminal 1
make dev-api      # terminal 2
make dev-web      # terminal 3
make seed         # about 2,000 synthetic cases and two live ones
```

Without the dataset scan (see [`data/README.md`](data/README.md)) the seed uses a generated stand-in, so the 3D view will not look like the pictures here.

Open `http://localhost:5173/lab/cases`. `make seed` deletes all case data in the database that `DATABASE_URL` names, so point it only at a database you can lose.

Then follow the [walkthrough](docs/walkthrough.md) step by step. Seeding, AI mode, tests and contracts are in [docs/development.md](docs/development.md).

## Docs

- [Walkthrough](docs/walkthrough.md): the six steps to click through, and how to check on a throwaway database.
- [Architecture](docs/architecture.md): the system as built, the decision loop, trust boundaries and what changes at larger scale.
- Decision records:
  - [0001](docs/adr/0001-state-machine-and-hash-chained-log.md) Case state machine and hash-chained event log
  - [0002](docs/adr/0002-large-files-and-presigned-urls.md) Large files in object storage, read through presigned URLs
  - [0003](docs/adr/0003-server-side-geometry.md) Clearance computed on the server with libigl
  - [0004](docs/adr/0004-sse-and-pg-boss.md) Background work on pg-boss, live updates over server-sent events
  - [0005](docs/adr/0005-dentist-magic-link.md) Dentist answers through a magic link
  - [0006](docs/adr/0006-llm-guardrail-fallback-and-mock-mode.md) LLM drafts behind a rule-based guardrail, with a template fallback and a mock mode
  - [0007](docs/adr/0007-tiered-approval.md) Tiered approval: auto-send policies and technician review
  - [0008](docs/adr/0008-rx-extraction-trust-boundary.md) Rx extraction: the model reads, deterministic code decides
- [Synthetic history](docs/synthetic-history.md): how the generated cases behind the dentist pages are made.
- [Evals](docs/evals.md): Rx extraction and dentist message results, mock and live.
- [Limits](docs/limits.md): what is not built yet and what the checks do not prove.
- [Development notes](docs/development.md): seeding, AI mode, tests, contracts and the README images.

## Licence and credits

© 2026 Owen Lee. All rights reserved. The code is public to read, but it is not open source: no licence is given to copy, change or reuse it.

The pictures in `docs/readme/` that show the dental scan are separate. They are shared under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), the licence of the [Bits2Bites dataset](https://ditto.ing.unimore.it/bits2bites) the scan comes from, and each one carries a credit line. The scan was changed: the crown preparation on it is simulated. The papers to cite are under [Citations](data/README.md#citations).
