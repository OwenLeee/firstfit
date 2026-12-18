import { useState } from 'react'

/** A stored file and a presigned URL for it. */
export interface SignedFile {
  fileId: string | null
  url: string | null
}

/**
 * Every API response re-signs its URLs, so the URL string changes even when
 * the file does not. Keep the previous URL while the file id is unchanged, so
 * the viewer does not reload (and re-frame) the same mesh on every refetch.
 */
export function keepUrlWhileSameFile(
  prev: SignedFile | undefined,
  next: SignedFile,
): SignedFile {
  if (!prev) return next
  const sameFile = prev.fileId !== null && prev.fileId === next.fileId
  const unchanged = prev.fileId === next.fileId && prev.url === next.url
  return sameFile || unchanged ? prev : next
}

/** The URL to load for a file, stable for as long as the file id is. */
/**
 * Like keepUrlWhileSameFile, except that a URL which has failed to load is
 * never kept: while `kept` is that URL, the first different URL replaces it
 * (and until one arrives, `kept` stays). Returns `kept` itself when nothing
 * changes.
 */
export function resolveStableUrl(
  kept: SignedFile,
  incoming: SignedFile,
  failedUrl: string | null,
): SignedFile {
  if (failedUrl !== null && kept.url === failedUrl) {
    return incoming.url !== null && incoming.url !== failedUrl ? incoming : kept
  }
  return keepUrlWhileSameFile(kept, incoming)
}

/** The URL to load for a file, stable for as long as the file id is. */
export function useStableFileUrl(
  fileId: string | null,
  url: string | null,
  failedUrl: string | null = null,
): string | null {
  const [kept, setKept] = useState<SignedFile>({ fileId, url })
  const next = resolveStableUrl(kept, { fileId, url }, failedUrl)
  // Updating state during render is React's pattern for deriving from props.
  if (next !== kept) setKept(next)
  return next.url
}
