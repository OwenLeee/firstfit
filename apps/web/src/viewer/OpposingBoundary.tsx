import { Component, type ReactNode } from 'react'

interface Props {
  /** Called once when the opposing arch fails to load or render. */
  onError: (error: unknown) => void
  children: ReactNode
}

/**
 * Contains a failure of the opposing arch: it renders nothing in its place and
 * leaves the prep arch, heatmap and pin on screen. A new mount (keyed by URL)
 * tries again.
 */
export class OpposingBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Opposing arch failed', error)
    this.props.onError(error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
