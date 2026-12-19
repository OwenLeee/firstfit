import { page } from './page.ts'

const CARDS: readonly [string, string][] = [
  ['Found too late', 'A prep with too little clearance is usually noticed at the lab, days after the patient has left the chair.'],
  ['Every fix costs', 'By then the choices are a second visit for a rescan, a crown that is too thin, or a remake after it fails.'],
  [
    'No record of the choice',
    'When a crown comes back, nobody can show what was measured, what the dentist was told and what they chose.',
  ],
]

export function problemHtml(): string {
  const cards = CARDS.map(
    ([title, text], i) =>
      `<div class="sheet"><p class="n">${String(i + 1).padStart(2, '0')}</p><p class="ct">${title}</p><p class="cb">${text}</p></div>`,
  ).join('')
  return page('cards3', cards)
}
