import { Component, type ReactNode } from 'react'

interface Props {
  /** Called by the reload button, e.g. to refetch fresh signed URLs. */
  onRetry: () => void | Promise<unknown>
  /** The boundary also resets when any of these change (e.g. fresh URLs). */
  resetKeys?: readonly unknown[]
  children: ReactNode
}

interface State {
  failed: boolean
}

/** Catches render and load errors from the 3D view so the page survives. */
export class ViewerErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('3D view failed', error)
  }

  componentDidUpdate(prev: Props) {
    const a = prev.resetKeys ?? []
    const b = this.props.resetKeys ?? []
    const changed = a.length !== b.length || a.some((v, i) => v !== b[i])
    if (this.state.failed && changed) this.setState({ failed: false })
  }

  // Does not reset itself: the view remounts once resetKeys change, i.e. once
  // fresh URLs have arrived. A failed refetch leaves the panel showing.
  private reload = () => {
    void Promise.resolve(this.props.onRetry()).catch((error: unknown) => {
      console.error('Reload failed', error)
    })
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="viewer viewer-error" role="alert">
        <p>The 3D view could not load.</p>
        <button type="button" className="btn" onClick={this.reload}>
          Reload view
        </button>
      </div>
    )
  }
}
