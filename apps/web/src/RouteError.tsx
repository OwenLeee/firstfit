/*
 * Shown when a page's code fails to load (a dropped connection, or file
 * names that changed with a new release) or the page fails while rendering.
 * Reloading fetches the current files again.
 */
import { Glyph, Icon } from './ui/Glyph'

function ReloadButton() {
  return (
    <button type="button" className="btn" onClick={() => window.location.reload()}>
      <Icon name="reload" />
      Reload
    </button>
  )
}

/** In place of the lab's pages, on a plain sheet. */
export function LabRouteError() {
  return (
    <div className="shell">
      <main className="page">
        <div className="page-head">
          <div role="alert">
            <h1>This page could not load</h1>
            <p>Check the connection, then reload the page.</p>
          </div>
        </div>
        <ReloadButton />
      </main>
    </div>
  )
}

/** In place of the dentist's page, in the slip's own wording. */
export function DentistRouteError() {
  return (
    <div className="slip-page">
      <main className="dentist">
        <p className="dentist-message error" role="alert">
          <Glyph name="triangle" />
          This page could not load. Check your connection, then reload.
        </p>
        <ReloadButton />
      </main>
    </div>
  )
}
