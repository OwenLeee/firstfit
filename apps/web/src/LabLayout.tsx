import { NavLink, Outlet } from 'react-router'
import { useLiveUpdates } from './live'
import { Icon } from './ui/Glyph'

/** Parent of every lab page. The public dentist page must stay outside it. */
export function LabLayout() {
  const live = useLiveUpdates()
  return (
    <div className="shell">
      <header className="chrome">
        <NavLink to="/lab/cases" className="wordmark">
          <Icon name="mark" />
          FirstFit
        </NavLink>
        <nav aria-label="Main">
          <NavLink to="/lab/cases">Cases</NavLink>
          <NavLink to="/lab/doctors">Dentists</NavLink>
          <NavLink to="/portal">Scanner portal</NavLink>
        </nav>
        <span className="spacer" />
        <span className={live === 'open' ? 'live' : 'live is-down'} role="status">
          <i aria-hidden="true" />
          <span className="live-text">
            {live === 'open'
              ? 'Live · updates without reloading'
              : live === 'connecting'
                ? 'Connecting…'
                : 'Reconnecting…'}
          </span>
        </span>
      </header>
      <Outlet />
    </div>
  )
}
