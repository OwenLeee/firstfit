import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const CSS_PATH = join(import.meta.dirname, 'base.css')

let cachedHead: string | undefined

function head(): string {
  if (cachedHead === undefined) {
    const require = createRequire(import.meta.url)
    const font = require.resolve('@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2')
    const fontFace = `@font-face { font-family: 'Archivo Variable'; font-style: normal; font-display: block; font-weight: 100 900; src: url('${pathToFileURL(font).href}') format('woff2-variations'); }`
    cachedHead = `<meta charset="utf-8"><style>${fontFace}\n${readFileSync(CSS_PATH, 'utf8')}</style>`
  }
  return cachedHead
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** A full HTML document whose figure is the element with id "fig". */
export function page(figClass: string, inner: string, bodyClass = ''): string {
  const bodyAttr = bodyClass ? ` class="${bodyClass}"` : ''
  return `<!doctype html>\n<html lang="en"><head>${head()}</head><body${bodyAttr}><div id="fig" class="${figClass}">${inner}</div></body></html>\n`
}
