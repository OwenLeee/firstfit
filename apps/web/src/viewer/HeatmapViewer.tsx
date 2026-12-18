import { Html, OrbitControls, useGLTF } from '@react-three/drei'
import { Canvas, useLoader, useThree } from '@react-three/fiber'
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import {
  type BufferGeometry,
  Mesh,
  MeshStandardMaterial,
} from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { type Point3, type Roi, occlusalPose } from './camera'
import { applyHeatmapColors } from './heatmap-colors'
import { OpposingBoundary } from './OpposingBoundary'

export type { Point3 }

export interface HeatmapViewerProps {
  /** Presigned URL of the prep-arch GLB carrying `_clearance` per vertex. */
  heatmapUrl: string
  /** Presigned URL of the opposing-arch STL, or null if there is none. */
  opposingUrl: string | null
  thresholdMm: number
  /** Location of the minimum (mm, prep mesh frame); null shows no pin. */
  minPoint: Point3 | null
  showOpposing: boolean
  /** Region of interest around the prep tooth (mm, prep mesh frame). */
  roi: Roi
  toothFdi: number
  /** Minimum clearance from the API; labels the pin. */
  minClearanceMm: number | null
}

const FOV_DEG = 35

/**
 * 3D clearance heatmap. The GLB and STL are rendered as-is in their shared
 * scan frame (mm), never re-centred, so `minPoint` lands where the engine
 * measured it.
 */
export function HeatmapViewer(props: HeatmapViewerProps) {
  // The URL that failed, so a fresh URL after a reload is tried again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  // True from mount until the prep arch is in the scene.
  const [loading, setLoading] = useState(true)
  const onReady = useCallback(() => setLoading(false), [])
  const opposingFailed =
    props.showOpposing && !!props.opposingUrl && props.opposingUrl === failedUrl
  return (
    <div className="viewer">
      {opposingFailed && (
        <p className="viewer-notice" role="status">
          The opposing arch could not load.
        </p>
      )}
      {loading && (
        <p className="viewer-loading" role="status">
          Loading 3D view…
        </p>
      )}
      <Canvas
        camera={{ fov: FOV_DEG, near: 0.5, far: 5000, up: [0, 1, 0] }}
        dpr={[1, 2]}
      >
        <color attach="background" args={['#f4f5f7']} />
        <hemisphereLight args={['#ffffff', '#8a8f99', 1.6]} />
        <directionalLight position={[20, -40, 60]} intensity={1.6} />
        {/* An <Html> fallback here would unmount its own React root mid-render. */}
        <Suspense fallback={<Loading onLoading={setLoading} />}>
          <Scene
            {...props}
            onOpposingError={setFailedUrl}
            onReady={onReady}
          />
        </Suspense>
      </Canvas>
    </div>
  )
}

/** Tells the overlay the prep arch is still loading, for as long as it is mounted. */
function Loading({ onLoading }: { onLoading: (loading: boolean) => void }) {
  useEffect(() => {
    onLoading(true)
  }, [onLoading])
  return null
}

function Scene({
  heatmapUrl,
  opposingUrl,
  thresholdMm,
  minPoint,
  showOpposing,
  roi,
  toothFdi,
  minClearanceMm,
  onOpposingError,
  onReady,
}: HeatmapViewerProps & {
  onOpposingError: (url: string) => void
  onReady: () => void
}) {
  // Presigned MinIO URLs; the engine never Draco/meshopt-compresses, so skip
  // those decoders (drei would otherwise fetch the Draco decoder from a CDN).
  const { scene } = useGLTF(heatmapUrl, false, false)

  const { geometries, materials } = useMemo(() => {
    const geometries: BufferGeometry[] = []
    const materials: MeshStandardMaterial[] = []
    scene.traverse((obj) => {
      if (!(obj instanceof Mesh)) return
      const geometry = obj.geometry as BufferGeometry
      if (!geometry.getAttribute('_clearance')) return
      geometries.push(geometry)
      const material = new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.65,
        metalness: 0,
      })
      obj.material = material
      materials.push(material)
    })
    return { geometries, materials }
  }, [scene])

  useEffect(
    () => () => {
      for (const m of materials) m.dispose()
    },
    [materials],
  )

  useEffect(() => {
    onReady()
  }, [onReady, scene])

  // Recolour in place on every threshold change; the meshes are not refetched.
  useLayoutEffect(() => {
    for (const g of geometries) applyHeatmapColors(g, thresholdMm)
  }, [geometries, thresholdMm])

  return (
    <>
      <primitive object={scene} />
      {opposingUrl && showOpposing && (
        // Its own boundary and Suspense: a failed or slow opposing arch must
        // not blank or hold back the prep arch.
        <OpposingBoundary
          key={opposingUrl}
          onError={() => onOpposingError(opposingUrl)}
        >
          <Suspense fallback={null}>
            <Opposing url={opposingUrl} />
          </Suspense>
        </OpposingBoundary>
      )}
      {minPoint && (
        <Pin
          point={minPoint}
          label={minClearanceMm === null ? '' : `${minClearanceMm.toFixed(2)} mm`}
        />
      )}
      <AimCamera roi={roi} toothFdi={toothFdi} />
    </>
  )
}

function Opposing({ url }: { url: string }) {
  const geometry = useLoader(STLLoader, url)
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial
        color="#b9c2d0"
        transparent
        opacity={0.35}
        depthWrite={false}
        roughness={0.8}
      />
    </mesh>
  )
}

function Pin({ point, label }: { point: Point3; label: string }) {
  return (
    <group position={point}>
      <mesh>
        <sphereGeometry args={[0.25, 24, 16]} />
        <meshStandardMaterial color="#1d4ed8" />
      </mesh>
      <Html position={[0, 0, 0.6]} center className="pin-label">
        {label}
      </Html>
    </group>
  )
}

/** Frames the ROI from above the occlusal surface. */
function AimCamera({ roi, toothFdi }: { roi: Roi; toothFdi: number }) {
  const camera = useThree((s) => s.camera)
  const pose = useMemo(
    () => occlusalPose(roi, toothFdi, FOV_DEG),
    // The ROI arrives as a fresh object on every refetch; key on its values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roi.center[0], roi.center[1], roi.center[2], roi.radius_mm, toothFdi],
  )
  useLayoutEffect(() => {
    camera.up.set(...pose.up)
    camera.position.set(...pose.position)
    camera.lookAt(...pose.target)
  }, [camera, pose])
  return <OrbitControls makeDefault target={pose.target} />
}
