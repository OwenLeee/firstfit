import { useGLTF } from '@react-three/drei'
import { useLoader } from '@react-three/fiber'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

/**
 * Drops the loaders' cached results for these URLs, a failed load included,
 * so the next viewer that asks for them fetches again.
 */
export function forgetLoaded(urls: {
  heatmapUrl: string | null
  opposingUrl: string | null
}) {
  if (urls.heatmapUrl) useGLTF.clear(urls.heatmapUrl)
  if (urls.opposingUrl) useLoader.clear(STLLoader, urls.opposingUrl)
}
