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
export function useStableFileUrl(
  fileId: string | null,
  url: string | null,
): string | null {
  const [kept, setKept] = useState<SignedFile>({ fileId, url })
  const next = keepUrlWhileSameFile(kept, { fileId, url })
  // Updating state during render is React's pattern for deriving from props.
  if (next !== kept) setKept(next)
  return next.url
}
