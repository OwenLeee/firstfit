import { Icon } from './Glyph'
import { lastPage, pageRange } from './page-range'

/**
 * Previous and Next under a list, with where the list is. Nothing when all
 * items fit on one page.
 */
export function Pagination({
  noun,
  page,
  pageSize,
  total,
  onPage,
}: {
  noun: string
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
}) {
  const last = lastPage(total, pageSize)
  if (last === 1) return null
  return (
    <nav className="pager" aria-label="Pagination">
      <p className="pager-range num">{pageRange(noun, { page, pageSize, total })}</p>
      <div className="pager-steps">
        <button
          type="button"
          className="btn btn--sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <Icon name="back" />
          Previous
        </button>
        <span className="pager-page num">{`Page ${page} of ${last}`}</span>
        <button
          type="button"
          className="btn btn--sm"
          disabled={page >= last}
          onClick={() => onPage(page + 1)}
        >
          Next
          <Icon name="forward" />
        </button>
      </div>
    </nav>
  )
}
