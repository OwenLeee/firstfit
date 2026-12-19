import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ViewerErrorBoundary } from './ViewerErrorBoundary'

function View({ url }: { url: string }) {
  if (url.includes('broken')) throw new Error('GLB failed')
  return <p>Showing {url}</p>
}

function renderAt(url: string, onRetry = vi.fn()) {
  const tree = (u: string) => (
    <ViewerErrorBoundary onRetry={onRetry} resetKeys={[u]}>
      <View url={u} />
    </ViewerErrorBoundary>
  )
  const view = render(tree(url))
  return { onRetry, show: (u: string) => view.rerender(tree(u)) }
}

describe('ViewerErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows the reload panel when the view fails, and asks for a reload', () => {
    const { onRetry } = renderAt('a-broken')
    expect(screen.getByRole('alert').textContent).toContain('The 3D view could not load.')
    fireEvent.click(screen.getByRole('button', { name: 'Reload view' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('keeps the panel while the keys stay the same', () => {
    const { show } = renderAt('a-broken')
    show('a-broken')
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('tries the view again once the keys change', () => {
    const { show } = renderAt('a-broken')
    show('b')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Showing b')).toBeTruthy()
  })
})
