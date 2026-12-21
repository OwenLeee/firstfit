import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DoctorDetail } from '../api'
import { detail, LEE_ID, recentCases, tooFewDetail } from './fixtures'

const net = { body: detail() as DoctorDetail, requests: [] as URL[] }

globalThis.fetch = (async (input: Request) => {
  net.requests.push(new URL(input.url))
  return new Response(JSON.stringify(net.body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

beforeEach(() => {
  net.body = detail()
  net.requests = []
})

const { DoctorPage } = await import('./DoctorPage')

async function renderPage(id = LEE_ID) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/lab/doctors/${id}`]}>
        <Routes>
          <Route path="/lab/doctors/:id" element={<DoctorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByRole('heading', { level: 1 })
}

describe('DoctorPage', () => {
  it('each $ figure is labelled Estimate and shows its formula and inputs', async () => {
    await renderPage()
    const blocks = screen.getAllByTestId('estimate')
    expect(blocks).toHaveLength(2)
    for (const block of blocks) {
      expect(within(block).getByText('Estimate')).toBeTruthy()
      expect(block.textContent).toMatch(/\$\d/)
      expect(within(block).getByText(/× average remake cost/)).toBeTruthy()
      expect(within(block).getByText('Average remake cost')).toBeTruthy()
    }
    const [prevented, guarantee] = blocks
    expect(prevented.textContent).toContain('$84.81')
    expect(prevented.textContent).toContain(
      '7 of 52 proceeded-after-flag cases were remade (lab history, synthetic)',
    )
    expect(guarantee.textContent).toContain('$140.00')
    expect(within(guarantee).getByText('Included')).toBeTruthy()
    expect(within(guarantee).getByText('Not included')).toBeTruthy()
    expect(guarantee.textContent).toContain(
      'The share the lab absorbs on a Charged per policy remake (normal remake policy)',
    )
    // Every $ figure on the page sits inside an estimate block.
    const dollars = (document.body.textContent ?? '').match(/\$\d[\d,.]*/g) ?? []
    const inBlocks = blocks.flatMap((b) => b.textContent?.match(/\$\d[\d,.]*/g) ?? [])
    expect(dollars.length).toBe(inBlocks.length)
  })

  it('the prevented figure on screen equals its inputs on screen multiplied', async () => {
    await renderPage()
    const [prevented] = screen.getAllByTestId('estimate')
    const values = [...prevented.querySelectorAll('.estimate-inputs dd .num')].map(
      (el) => el.textContent ?? '',
    )
    expect(values).toEqual(['9', '7 ÷ 52 (≈ 13.5%)', '$70'])
    const product = values
      .map((v) => {
        const f = /^(\d+) ÷ (\d+)/.exec(v)
        return f ? Number(f[1]) / Number(f[2]) : Number(v.replace('$', ''))
      })
      .reduce((a, b) => a * b, 1)
    const shown = Number(prevented.querySelector('.estimate-usd')?.firstChild?.textContent?.replace('$', ''))
    expect(Math.round(product * 100) / 100).toBe(shown)
  })

  it('a recent case names its tooth, guarantee, reading and created date, for the phone card', async () => {
    net.body = detail({ recentCases })
    await renderPage()
    const table = screen.getByRole('table', { name: 'Dr. A. Lee: recent cases' })
    const row = within(table).getByRole('link', { name: '7d3a91c4' }).closest('tr')!
    const fields = [...row.querySelectorAll('td[data-label]')]
    expect(fields.map((td) => td.getAttribute('data-label'))).toEqual([
      'Tooth',
      'Guarantee',
      'Min clearance',
      'Created',
    ])
    // None of them is hidden on a phone.
    expect(fields.filter((td) => td.classList.contains('col-opt'))).toEqual([])
    expect(fields.map((td) => td.textContent)).toEqual([
      '36',
      'Excluded',
      '0.60 mm',
      expect.any(String),
    ])
  })

  it('recent cases carry no ruler and no verdict colour', async () => {
    net.body = detail({ recentCases })
    await renderPage()
    const table = screen.getByRole('table', { name: 'Dr. A. Lee: recent cases' })
    expect(table.querySelector('svg')).toBeNull()
    const verdict = table.querySelector(
      '.s-pass, .s-flag, .s-hold, .v-pass, .v-flag, .v-hold, .badge, .tol, .is-short, .error',
    )
    expect(verdict).toBeNull()
    expect(within(table).queryByText('Doctor')).toBeNull()
    expect(table.textContent).toContain('QC flagged')
    expect(table.textContent).toContain('0.60 mm')
    expect(table.textContent).toContain('Excluded')
    expect(table.textContent).toContain('Guaranteed')
    expect(within(table).getAllByText('Synthetic')).toHaveLength(2)
    expect(within(table).getByRole('link', { name: '7d3a91c4' }).getAttribute('href')).toBe(
      `/lab/cases/${recentCases[1].id}`,
    )
  })

  it('an assumed rate says assumed', async () => {
    const base = detail()
    net.body = detail({
      prevented: {
        ...base.prevented,
        rate: 0.07,
        rateSource: { kind: 'assumed', remade: null, proceeded: null },
        inputs: [
          base.prevented.inputs[0],
          { name: 'Remake rate after Proceed as is', value: '7%', source: 'assumed' },
          base.prevented.inputs[2],
        ],
      },
    })
    await renderPage()
    const [prevented] = screen.getAllByTestId('estimate')
    const rateRow = within(prevented)
      .getByText('Remake rate after Proceed as is')
      .closest('div') as HTMLElement
    expect(rateRow.textContent).toContain('7%')
    expect(rateRow.textContent).toContain('assumed')
  })

  it('too few cases shows counts only and no next step', async () => {
    net.body = tooFewDetail()
    await renderPage(net.body.id)
    expect(screen.getByText('Too few cases to compare (12 cases; 20 needed)')).toBeTruthy()
    const main = screen.getByRole('main')
    expect(main.textContent).not.toMatch(/\d%/)
    expect(main.textContent).not.toMatch(/adjusted/)
    expect(screen.queryByText(/Suggested next step/)).toBeNull()
    expect(screen.queryByText(/Suggestion — the lab decides/)).toBeNull()
    expect(screen.queryAllByTestId('estimate')).toHaveLength(0)
    expect(main.textContent).toContain('10 of 12')
  })

  it('the next step says it is a suggestion and links the reference', async () => {
    await renderPage()
    const step = screen.getByTestId('next-step')
    expect(step.textContent?.startsWith('Suggestion — the lab decides.')).toBe(true)
    const link = within(step).getByRole('link', {
      name: /Share a reference on crown prep reduction/,
    })
    expect(link.getAttribute('href')).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC6543926/')
    expect(link.getAttribute('rel')).toContain('noreferrer')
    expect(link.getAttribute('target')).toBe('_blank')
  })

  it('a callback window or nothing is said in plain words', async () => {
    net.body = detail({
      nextStep: { kind: 'callback_window', title: null, url: null, reason: null },
    })
    await renderPage()
    expect(screen.getByTestId('next-step').textContent).toContain('Agree a callback window')
  })

  it('says how many of the cases are live when one was sent in through the portal', async () => {
    await renderPage()
    expect(
      screen.getByText(
        'Synthetic dentist. 40 of 41 cases in the period are generated history; 1 is live.',
      ),
    ).toBeTruthy()
  })

  it('says every case is generated history when none is live', async () => {
    net.body = detail({ liveCases: 0 })
    await renderPage()
    expect(
      screen.getByText('Synthetic dentist. All 41 cases in the period are generated history.'),
    ).toBeTruthy()
  })

  it('says every case is live when none is generated history', async () => {
    net.body = detail({ cases: 3, liveCases: 3 })
    await renderPage()
    expect(screen.getByText('Synthetic dentist. All 3 cases in the period are live.')).toBeTruthy()
    expect(screen.queryByText(/generated history/)).toBeNull()
  })

  it('names the dentist and shows the lab rate as context', async () => {
    await renderPage()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Dr. A. Lee')
    expect(screen.getByText(/Lab-wide 85.0%/)).toBeTruthy()
    expect(screen.getByRole('main').textContent).toContain('25 of 41 · adjusted 69.0%')
    expect(screen.getByText(/6 min 30 s/)).toBeTruthy()
    expect(
      screen.getByText(/taken from the latest request sent on each case\. A reply by anyone at the practice counts\./),
    ).toBeTruthy()
    expect(net.requests[0].searchParams.get('period')).toBe('90d')
  })
})
