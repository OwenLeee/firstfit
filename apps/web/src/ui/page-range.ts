/** The last page of `total` items, `pageSize` at a time; 1 when there are none. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

/** Which items a page shows, for example "Cases 21–23 of 23". */
export function pageRange(
  noun: string,
  { page, pageSize, total }: { page: number; pageSize: number; total: number },
): string {
  const first = (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)
  return `${noun} ${first}–${last} of ${total}`
}
