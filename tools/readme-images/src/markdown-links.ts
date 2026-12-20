import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export interface DeadLink {
  /** The link target as written. */
  target: string
  kind: 'missing-file' | 'missing-anchor'
}

/** Reads a file's text, or undefined when it does not exist or is a folder. */
export type ReadText = (path: string) => string | undefined

const readFromDisk: ReadText = (path) =>
  existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : undefined

const existsOnDisk = (path: string): boolean => existsSync(path)

/** The text with fenced code blocks and inline code spans blanked out. */
function withoutCode(text: string): string {
  const lines = text.split('\n')
  let fence: string | undefined
  const kept = lines.map((line) => {
    const opener = /^\s*(`{3,}|~{3,})/.exec(line)
    if (fence === undefined && opener) {
      fence = opener[1]![0]!.repeat(opener[1]!.length)
      return ''
    }
    if (fence !== undefined) {
      if (line.trim().startsWith(fence)) fence = undefined
      return ''
    }
    return line.replace(/`+[^`]*`+/g, '')
  })
  return kept.join('\n')
}

/** Inline links and images: [text](target "title"), with <target> and the three title forms. */
const INLINE = /\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
/** Reference definitions: [label]: target, or [label]: <target>. */
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s*(?:<([^>\n]+)>|(\S+))/gm
/** An <a> or <img> tag; quoted attribute values may contain ">". */
const TAG = /<(?:a|img)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
/** One attribute at a time, so a name inside another attribute's value is never read as an attribute. */
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

/**
 * Link targets: [text](target), ![alt](target), reference definitions, and the href or src of
 * <a> and <img> tags (quoted or not).
 */
export function linkTargets(text: string): string[] {
  const plain = withoutCode(text)
  const targets: string[] = []
  for (const m of plain.matchAll(INLINE)) targets.push((m[1] ?? m[2])!)
  for (const m of plain.matchAll(DEFINITION)) targets.push((m[1] ?? m[2])!)
  for (const tag of plain.matchAll(TAG)) {
    for (const attr of tag[1]!.matchAll(ATTRIBUTE)) {
      const value = attr[2] ?? attr[3] ?? attr[4]
      if (value !== undefined && /^(href|src)$/i.test(attr[1]!)) targets.push(value)
    }
  }
  return targets
}

/** GitHub's heading anchor: lower case, punctuation other than hyphens removed, spaces to hyphens. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/** The anchors a markdown file's headings produce, with GitHub's -1, -2 suffixes for repeats. */
export function headingSlugs(text: string): Set<string> {
  const lines = text.split('\n')
  const seen = new Map<string, number>()
  const slugs = new Set<string>()
  let inFence = false
  for (const line of lines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence
    if (inFence) continue
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)
    if (!h) continue
    const base = slug(h[1]!)
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    slugs.add(n === 0 ? base : `${base}-${n}`)
  }
  return slugs
}

/** Dead relative links in markdown text that lives at `file`. */
export function deadLinksIn(
  text: string,
  file: string,
  read: ReadText = readFromDisk,
  exists: (path: string) => boolean = (p) => read(p) !== undefined || existsOnDisk(p),
): DeadLink[] {
  const dead: DeadLink[] = []
  for (const target of linkTargets(text)) {
    if (/^(https?:|mailto:)/i.test(target)) continue
    const hashAt = target.indexOf('#')
    const pathPart = hashAt === -1 ? target : target.slice(0, hashAt)
    const fragment = hashAt === -1 ? undefined : decodeURIComponent(target.slice(hashAt + 1))
    const resolved = pathPart === '' ? file : resolve(dirname(file), decodeURIComponent(pathPart))
    if (pathPart !== '' && !exists(resolved)) {
      dead.push({ target, kind: 'missing-file' })
      continue
    }
    if (fragment === undefined || fragment === '') continue
    const targetText = pathPart === '' ? text : read(resolved)
    if (targetText === undefined || !resolved.endsWith('.md')) continue
    if (!headingSlugs(targetText).has(fragment.toLowerCase())) dead.push({ target, kind: 'missing-anchor' })
  }
  return dead
}

/** Dead relative links in the markdown file at `file`. */
export function deadLinks(file: string): DeadLink[] {
  return deadLinksIn(readFileSync(file, 'utf8'), file)
}
