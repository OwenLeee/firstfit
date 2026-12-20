import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { components } from '@firstfit/contracts/api'
import { REPO_ROOT } from './paths.ts'

export type CaseSummaryDto = components['schemas']['CaseSummaryDto']
export type CaseDetailDto = components['schemas']['CaseDetailDto']
export type CasePageDto = components['schemas']['CasePageDto']
/** The newest shipped case: its summary fields, and whether a remake is logged on it. */
export type ShippedCase = CaseSummaryDto & Pick<CaseDetailDto, 'remake'>

export interface StartCases {
  flagged: CaseSummaryDto
  conflict: CaseSummaryDto
  shipped: ShippedCase
}

/** The dentists and tooth the seed's two live scenarios and its shipped case use. */
const FLAGGED_DOCTOR = 'Dr. A. Lee'
const CONFLICT_DOCTOR = 'Dr. M. Novak'
const TOOTH = 36

export const WEB_URL = process.env.WEB_URL ?? 'http://localhost:5173'
const ENGINE_URL = process.env.ENGINE_URL ?? 'http://localhost:8000'

const REFUSED = 'Not a freshly seeded database:'
const RESEED = 'Run `make seed` against the throwaway database, then run this again. Nothing was changed.'

function refuse(condition: string): never {
  throw new Error(`${REFUSED} ${condition}. ${RESEED}`)
}

/**
 * Checks that the cases are exactly as `make seed` leaves them, so the walk only changes
 * what the seed has just written. Pure: the caller fetches the three inputs.
 */
export function checkStartState(
  open: CaseSummaryDto[],
  review: CaseSummaryDto[],
  newestShipped: ShippedCase | undefined,
): StartCases {
  const liveFlagged = open.filter((c) => !c.synthetic && c.doctorName === FLAGGED_DOCTOR)
  if (liveFlagged.length !== 1) {
    refuse(`expected 1 live open case for ${FLAGGED_DOCTOR}, found ${liveFlagged.length} live open cases for ${FLAGGED_DOCTOR}`)
  }
  const flagged = liveFlagged[0]!
  if (flagged.toothFdi !== TOOTH) refuse(`the live case for ${FLAGGED_DOCTOR} is on tooth ${flagged.toothFdi}, not ${TOOTH}`)
  if (flagged.status !== 'AWAITING_DECISION') {
    refuse(`the live case for ${FLAGGED_DOCTOR} is ${flagged.status}, not awaiting the dentist's decision`)
  }
  if (flagged.minClearanceMm === null || flagged.minClearanceMm >= flagged.thresholdMm) {
    refuse(`the live case for ${FLAGGED_DOCTOR} is not measured below its threshold`)
  }

  const liveConflict = review.filter((c) => !c.synthetic && c.doctorName === CONFLICT_DOCTOR && c.toothFdi === TOOTH)
  if (liveConflict.length !== 1) {
    refuse(`expected 1 live case for ${CONFLICT_DOCTOR}, tooth ${TOOTH}, waiting in review, found ${liveConflict.length}`)
  }

  if (!newestShipped) refuse('there is no shipped case')
  if (!newestShipped.synthetic || newestShipped.doctorName !== FLAGGED_DOCTOR || newestShipped.toothFdi !== TOOTH) {
    refuse(`the newest shipped case is not the generated one for ${FLAGGED_DOCTOR}, tooth ${TOOTH}`)
  }
  if (newestShipped.remake !== null) refuse('the newest shipped case already has a remake logged')

  return { flagged, conflict: liveConflict[0]!, shipped: newestShipped }
}

/**
 * Checks the case list before the step 2 row is shot: the "Needs review" tab, which the step 2 header
 * names, is the selected one, and it lists the conflict case. Pure: the caller reads the page.
 */
export function checkReviewRow(selectedTabs: string[], rowIds: string[], conflictShortId: string): void {
  const selected = selectedTabs.map((t) => t.trim())
  if (selected.length !== 1 || !/^Needs review\b/.test(selected[0]!)) {
    throw new Error(`The case list is not on the Needs review tab, which the step 2 header names (selected: ${selected.join(', ') || 'none'})`)
  }
  const rows = rowIds.map((r) => r.trim())
  if (!rows.includes(conflictShortId)) {
    throw new Error(`The Needs review tab does not list the conflict case ${conflictShortId} (rows: ${rows.join(', ') || 'none'})`)
  }
}

const SCAN_FILES = ['data/cases/b2b-flagged/prep.stl', 'data/cases/b2b-passed/prep.stl']

/** The images credit the Bits2Bites scan, so the real scan must be what the seed used. */
export function scanSource(repoRoot: string): 'bits2bites' {
  const absent = SCAN_FILES.filter((f) => !existsSync(join(repoRoot, f)))
  if (absent.length > 0) {
    throw new Error(
      `The real scan is not downloaded (${absent.join(', ')} missing), so the seed used the stand-in mesh and the images would credit a scan they do not show. Download it as data/README.md describes, reseed, then run this again. Nothing was changed.`,
    )
  }
  return 'bits2bites'
}

async function reach(name: string, url: string): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url)
  } catch (err) {
    throw new Error(`${name} is not reachable at ${url} (${(err as Error).message}). Start it in mock mode and run this again. Nothing was changed.`)
  }
  if (!res.ok) throw new Error(`${name} answered ${res.status} at ${url}. Nothing was changed.`)
  return res
}

export async function getJson<T>(path: string): Promise<T> {
  const res = await reach('The API (through the web server)', `${WEB_URL}${path}`)
  return (await res.json()) as T
}

/** Servers, ffmpeg and the scan source, then the start state. Changes nothing. */
export async function preflight(): Promise<StartCases> {
  await reach('The web server', `${WEB_URL}/`)
  await reach('The API (through the web server)', `${WEB_URL}/api/cases?view=open`)
  await reach('The engine', `${ENGINE_URL}/health`)
  try {
    await promisify(execFile)('ffmpeg', ['-version'])
  } catch {
    throw new Error('ffmpeg is not on PATH. Install it and run this again. Nothing was changed.')
  }
  scanSource(REPO_ROOT)

  const open = await getJson<CasePageDto>('/api/cases?view=open&pageSize=100')
  const review = await getJson<CasePageDto>('/api/cases?view=review&pageSize=100')
  const shipped = await getJson<CasePageDto>('/api/cases?view=shipped&pageSize=1')
  const newest = shipped.items[0]
  const detail = newest ? await getJson<CaseDetailDto>(`/api/cases/${newest.id}`) : undefined
  return checkStartState(open.items, review.items, detail)
}
