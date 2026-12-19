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
  /** The resetKeys of the last render, to tell when they change. */
  resetKeys: readonly unknown[]
}

const sameKeys = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** Catches render and load errors from the 3D view so the page survives. */
export class ViewerErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKeys: this.props.resetKeys ?? [] }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  // New keys (e.g. fresh URLs) clear a failure before the next render.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    const keys = props.resetKeys ?? []
    if (sameKeys(state.resetKeys, keys)) return null
    return { failed: false, resetKeys: keys }
  }

  componentDidCatch(error: unknown) {
    console.error('3D view failed', error)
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
