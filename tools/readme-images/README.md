# readme-images

Makes every picture in the project README from the running app, so the pictures show what the app really does and can be made again after the interface changes.

## What it makes

Fifteen files in `docs/readme/`:

| File | What it shows |
|---|---|
| `banner.png` | The name, one line on what FirstFit does, and the heatmap of the flagged scan with its two figures |
| `overview.gif` | About 12 seconds, looping: the 3D view turns, the dentist taps Rescan now on a phone, the lab page goes On hold by itself, then the rescan passes |
| `problem.png` | The three problem cards |
| `step-1-measured.png` | The flagged case as the lab sees it: the lab's page from its top bar through Scan, Measurement and Decision |
| `step-2-rx.png` | A prescription whose form and notes disagree (the Prescription section), under it the case's row on the case list's Needs review tab, and beside them the drafted message waiting for a technician (the Decision section) |
| `step-3-dentist.png` | The lab's Decision section after the dentist answered, beside the dentist's phone page down to the three options |
| `step-4-pass.png` | The same case after the rescan passed, framed like step 1 |
| `step-5-remake.png` | A remake on a shipped case: the suggestion, the evidence and the lab's decision |
| `step-6-dentist-page.png` | A dentist's page in one piece, from the top bar to the end of Estimates: counts first, the flag mix, then the two estimates |
| `inside-engine.png`, `inside-event-log.png`, `inside-model.png`, `inside-approval.png` | Small pictures for the "What is inside" table: the heatmap, the event log with its hashes and "Chain verified" (taken from a 760 px wide page so the whole table fits), the prescription and the drafted message |
| `architecture.png` | The parts of the system, drawn from the same boxes as the diagram in `docs/architecture.md` |
| `facts.json` | The figures read from the app during the run; every number in the pictures comes from here |

Every image that shows the Bits2Bites scan carries the line "Scan: Bits2Bites dataset (CC BY-NC-SA 4.0)" inside the image: the banner, steps 1, 4 and 5, the `inside-engine` thumbnail and the GIF. Which screenshots show the scan is set once in `src/manifest.ts`, and the templates add the line to any image that uses one.

## What it needs

- Docker running Postgres and MinIO (`make up`).
- The engine, the API and the web app running in mock mode (`AI_MODE=mock`) on a freshly seeded database. Use a throwaway one: see [Checking on a throwaway database](../../docs/walkthrough.md#checking-on-a-throwaway-database).
- The real scan downloaded and prepared as [data/README.md](../../data/README.md) describes, before seeding. The pictures credit the Bits2Bites scan, so the stand-in mesh is refused.
- ffmpeg on `PATH`.
- Chromium for Playwright, installed once: `pnpm --filter readme-images exec playwright install chromium`.

## How to run it

```sh
make seed            # against the throwaway database
make readme-images
```

The run walks the app the way a lab and a dentist would: it issues a dentist link, taps Rescan now, submits the rescan, logs a remake and records a decision. That changes the cases, so **every run needs a fresh `make seed`**. A run takes about a minute on a Mac with hardware graphics, longer where the 3D view is drawn in software.

Lab pages are captured 1,280 px wide, the narrowest width at which the case page keeps Scan, Measurement and Decision side by side without awkward wrapping, and each shot is clipped to the page's white sheet, not the browser window. The dentist's phone page is 390 px wide. The Needs review row in step 2 is taken from a 640 px wide list, where each case is one row of its own; wider than that, up to 800 px, the list keeps all its columns and scrolls sideways.

Each step can also run on its own: `pnpm --filter readme-images capture` (walk the app, save screenshots, facts and GIF frames to `.work/`), `render` (screenshots to pictures), `gif` (frames to the GIF). Only `make readme-images` copies the result to `docs/readme/`.

## What it refuses

It checks before it clicks anything, and stops without changing anything when:

- a server is not reachable: the message names the server and its address;
- ffmpeg is not on `PATH`;
- the real scan is not downloaded: "The real scan is not downloaded …";
- the database is not freshly seeded: "Not a freshly seeded database: …", naming what it found, for example that the live case for Dr. A. Lee is no longer awaiting the dentist's decision.

It cannot tell a throwaway database from your development database. Any database straight after `make seed` passes the check, and the run then changes those cases (it issues a dentist link, taps Rescan now, submits the rescan, logs a remake) and rewrites `docs/readme/`. Point the servers at a throwaway database before running it.

The pictures in `docs/readme/` are replaced only when all fifteen files are present and each is within its size limit (500 kB for a full-width picture, 150 kB for a small one, 5 MB for the GIF, 10 MB for the folder). If publishing fails, the old files are put back; if even that fails, the error names the folder they were kept in. If a run is interrupted (for example with Ctrl-C) while it publishes, `git checkout -- docs/readme` restores the committed images.

## When to run it again

After a change to a screen the pictures show. Not on every commit: the dates and case numbers in the screenshots change with every run, so a rerun always changes every file.
