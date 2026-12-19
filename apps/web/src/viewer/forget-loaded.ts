import { useGLTF } from '@react-three/drei'
import { useLoader } from '@react-three/fiber'
import { useEffect } from 'react'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

interface LoadedUrls {
  heatmapUrl: string | null
  opposingUrl: string | null
}

/**
 * Drops the loaders' cached results for these URLs, a failed load included,
 * so the next viewer that asks for them fetches again.
 */
export function forgetLoaded({ heatmapUrl, opposingUrl }: LoadedUrls) {
  if (heatmapUrl) useGLTF.clear(heatmapUrl)
  if (opposingUrl) useLoader.clear(STLLoader, opposingUrl)
}

/** How many mounted viewers show each URL. */
const inUse = new Map<string, number>()

function hold(url: string) {
  inUse.set(url, (inUse.get(url) ?? 0) + 1)
}

function release(url: string) {
  const left = (inUse.get(url) ?? 1) - 1
  if (left > 0) inUse.set(url, left)
  else inUse.delete(url)
}

/**
 * Keeps the loaders' cache for these URLs while the viewer shows them and
 * forgets them after, so a tab that opens many cases does not keep every
 * mesh. Forgetting waits a task, so an immediate remount (React's strict
 * mode) keeps what it loaded.
 */
export function useForgetWhenUnused({ heatmapUrl, opposingUrl }: LoadedUrls) {
  useEffect(() => {
    const urls = [heatmapUrl, opposingUrl].filter((u): u is string => !!u)
    for (const url of urls) hold(url)
    return () => {
      for (const url of urls) release(url)
      setTimeout(() => {
        forgetLoaded({
          heatmapUrl: heatmapUrl && !inUse.has(heatmapUrl) ? heatmapUrl : null,
          opposingUrl: opposingUrl && !inUse.has(opposingUrl) ? opposingUrl : null,
        })
      }, 0)
    }
  }, [heatmapUrl, opposingUrl])
}
