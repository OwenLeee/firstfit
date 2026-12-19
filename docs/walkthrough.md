# End-to-end walkthrough

This walks through FirstFit from a fresh seed: a scan comes in, a flagged case goes to the dentist, the dentist asks for a rescan, the rescan passes, a shipped crown comes back as a remake, and the dentist pages show what the history says. It runs in mock mode, with no model calls and no network.

## Start state

Mock mode is the default in `.env.example` (`AI_MODE=mock`). Check that `.env` says so.

On your own machine, with nothing in the database you want to keep:

```sh
make up           # Postgres and MinIO
make reset        # DESTRUCTIVE: drops and recreates the database named by DATABASE_URL. Own machine only.
make dev-engine   # terminal 1
make dev-api      # terminal 2
make dev-web      # terminal 3
make seed         # resets case data, writes the synthetic history and the walkthrough case, starts two scenarios
```

`make seed` also deletes all case data in the database it points at, and refuses a database that is not on `localhost` unless `FORCE_SEED=1` is set. To leave your development database alone, use the recipe in [Checking on a throwaway database](#checking-on-a-throwaway-database) instead.

Open http://localhost:5173/lab/cases. The top bar has **Cases**, **Dentists** and **Scanner portal**.

## Step 1: a scan comes in

The seed starts two scenarios through the scanner portal, as if two dentists had just finished a scan. Open the **Cases** page on the **Open** tab. Within a few seconds the two new cases appear, for Dr. A. Lee and Dr. M. Novak, both tooth 36. The page updates by itself as each case moves on; there is no need to reload.

The `fcz-auto` scenario is Dr. A. Lee's case: the Rx form leaves the material empty and the notes say "#36 FCZ, A2, keep occl light pls".

## Step 2: the auto-sent case

Click Dr. A. Lee's case. You should see:

- The **Prescription** section reads the material as Zirconia from "FCZ" in the notes, with that word highlighted as its evidence.
- **Required minimum** 1.00 mm in the header, the threshold for zirconia.
- The 3D heatmap of the prepared tooth with a pin at the tightest point, 0.60 mm. The procedural stand-in, used when the real scan is not downloaded, is made with a 0.6 mm gap (`data/README.md`).
- The request was sent to the dentist at once under auto-send policy #3, because one clearance finding on zirconia from the notes is what that policy covers. It does not wait for a technician.
- The event log at the bottom, with "Chain verified".

## Step 3: the case that needs a person, and the dentist's answer

Go back to **Cases** and open the **Needs review** tab. Dr. M. Novak's `rx-conflict` case is there: the Rx form says e.max and the notes say "zirc", so the material is in conflict. Click it. A drafted message to the dentist is ready to edit and send; the case waits for a technician.

Now answer as the dentist on the first case. Open Dr. A. Lee's case again and click **Issue new dentist link** (a request sent by a policy has no link until the lab issues one). Copy the link and open it in a phone-sized window. The page shows the measurement, the heatmap and three options. Choose **Rescan now**.

Back on the lab page, the case shows **On hold** within a couple of seconds.

## Step 4: the rescan

Open **Scanner portal**. Under **Cases on hold**, click **Submit rescan** for the case. The rescan is measured the same way. Dr. A. Lee's case moves to **QC passed** with the pin at 1.20 mm, carries the "FirstFit Guaranteed" badge, and its event log still says "Chain verified".

## Step 5: a shipped crown comes back

Go to **Cases** and open the **Shipped** tab. The newest case is Dr. A. Lee's crown on tooth 36, marked Synthetic: the seed made it from the same flagged scan, sent it under policy #3, recorded the dentist's Proceed as is, and shipped it three weeks ago. Click it.

1. Click **Log remake**, choose the reason "Too thin or perforated after adjustment", and click **Log remake** in the form.
2. The **Remake** section shows the suggestion **Charge per policy (50%)**, with the reason: "the dentist chose Proceed as is on <date>, after a 0.60 mm finding". Under **Evidence from the original case** are the heatmap with **Threshold used** 1.00 mm, the dentist's decision with the hash recorded when it was sent, and "Chain verified".
3. Record a decision that differs from the suggestion: choose **Waived as goodwill**. The note becomes required ("Say why the decision differs from the suggestion"). Add one and click **Record decision**.
4. The case shows **Remake in progress**. The event log has two new events, the remake logged and the lab's decision, and still says "Chain verified".

## Step 6: the dentist pages

Click **Dentists** in the top bar. The list shows every dentist in surname order, with the period's case count, first-time pass and open remakes. It is never ordered by a rate. Dentists with too few cases say "Too few cases to compare" instead of a rate. The page says the dentists are synthetic and their history is generated; only cases sent in through the scanner portal are live.

Click **Dr. A. Lee**. The page opens on **Last 90 days**; **All** shows the whole history. You should see:

- A line saying how many of the period's cases are generated history and how many are live. The two cases from steps 1 to 4 are Dr. A. Lee's and Dr. M. Novak's live cases.
- Each rate as a count, "k of n", with the adjusted rate and the lab-wide rate beside it. The adjusted rate pulls a small count toward the lab's rate for the same period. Dr. A. Lee's clearance-flag rate is far above the lab's.
- Response time: the median time from the latest message sent on a case to the answer, by the dentist or an assistant.
- Two dollar figures under **Estimates**, each labelled "Estimate" with its formula and inputs. **Remakes prevented by rescans** multiplies the rescans that were not then sent on as is, the lab's remake rate after Proceed as is (shown as its exact fraction), and the cost of one remake. **Guarantee cost** counts the covered and goodwill remakes, including the one recorded in step 5 when you look at a period that contains it, and says what it leaves out.
- **Suggested next step**, marked "Suggestion — the lab decides": here **Share a reference on crown prep reduction**, with a link to open-access teaching material, because Dr. A. Lee's adjusted clearance-flag rate is at least 1.5 times the lab's (`flagRateRatioForReference` in `apps/api/src/doctors/doctor-metrics.config.ts`).
- **Recent cases**, newest scans first, in a plain table.

Go back to **All dentists** and click **Dr. P. Haddad**. With 12 cases in the whole history, fewer in the last 90 days, the page says "Too few cases to compare" and shows counts only: no adjusted rates and no suggested next step. Dr. J. Moreau, who answers slowly, gets **Agree a callback window** instead.


## Step 7: the engineering docs

The README links the [architecture overview](./architecture.md), the [decision records](./adr/) and this walkthrough.

## Checking on a throwaway database

This runs the walkthrough on a database of its own, `firstfit_e2e`, and drops it afterwards. Your development database is not touched. Stop any dev servers on ports 8000, 3000 and 5173 first, then, from the repo root in one shell:

```sh
make up
docker compose exec postgres dropdb -U postgres --if-exists firstfit_e2e
docker compose exec postgres createdb -U postgres firstfit_e2e
export DATABASE_URL=postgresql://postgres:firstfit@localhost:5432/firstfit_e2e AI_MODE=mock
unset ANTHROPIC_API_KEY
pnpm --filter api exec prisma migrate deploy
```

Start `make dev-engine`, `make dev-api` and `make dev-web` from that same shell (or with the same two variables exported in each terminal), then run `make seed` and walk steps 1 to 7. `make dev-engine` also reads `.env`, so an `ANTHROPIC_API_KEY` set there comes back in the engine; in mock mode it is never used, but take it out of `.env` if no key should be present at all. The seed reads `DATABASE_URL` from the environment before `.env`, so it writes only to `firstfit_e2e`. When you are done, stop the servers and drop the database:

```sh
docker compose exec postgres dropdb -U postgres firstfit_e2e
```
