import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { rows } from './fixtures'

const requests: URLSearchParams[] = []

globalThis.fetch = (async (input: Request) => {
  const url = new URL(input.url)
  requests.push(url.searchParams)
  // The API's order: by name.
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { DoctorListPage } = await import('./DoctorListPage')

async function renderPage(path = '/lab/doctors') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <DoctorListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('Dr. A. Lee')
}

describe('DoctorListPage', () => {
  it('renders rows in the order the API sends, with no sort controls', async () => {
    await renderPage()
    const table = screen.getByRole('table')
    const names = within(table)
      .getAllByRole('link')
      .map((a) => a.textContent)
    expect(names).toEqual(['Dr. A. Lee', 'Dr. P. Haddad', 'Dr. W. Chen'])
    // No sort controls: headers are plain text, nothing sortable or clickable.
    for (const th of within(table).getAllByRole('columnheader')) {
      expect(th.getAttribute('aria-sort')).toBeNull()
      expect(within(th).queryByRole('button')).toBeNull()
    }
    expect(screen.queryByText(/rank|best|worst|top/i)).toBeNull()
    expect(
      screen.getByText(
        'All dentists are synthetic; their case history is generated, apart from cases sent in through the scanner portal.',
      ),
    ).toBeTruthy()
  })

  it('a low-n row says too few cases', async () => {
    await renderPage()
    const row = screen.getByText('Dr. P. Haddad').closest('tr') as HTMLElement
    expect(within(row).getByText('Too few cases to compare')).toBeTruthy()
    expect(row.textContent).not.toMatch(/%/)
    const lee = screen.getByText('Dr. A. Lee').closest('tr') as HTMLElement
    expect(lee.textContent).toContain('25 of 41 · adjusted 66.0%')
  })

  it('links each dentist to their page, keeping the period', async () => {
    await renderPage('/lab/doctors?period=all')
    expect(screen.getByRole('link', { name: 'Dr. A. Lee' }).getAttribute('href')).toBe(
      `/lab/doctors/${rows[0].id}?period=all`,
    )
    expect(requests.at(-1)?.get('period')).toBe('all')
    expect(screen.getByRole('tab', { name: 'All' }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })
})
