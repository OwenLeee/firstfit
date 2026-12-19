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
import { useForgetWhenUnused } from './forget-loaded'
import { applyHeatmapColors, CLEARANCE_ATTRIBUTE, OUTSIDE_ROI_MM } from './heatmap-colors'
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
  /** The pin's value as the page shows it (e.g. "0.996"); two decimals otherwise. */
  minClearanceText?: string
  /** Offered when the opposing arch fails, e.g. to fetch a fresh URL for it. */
  onRetryOpposing?: () => void
}

const FOV_DEG = 35

/**
 * Adds two marks to the vertex colours that do not rely on colour: a hatch
 * over every surface below the required minimum, and a dark contour where the
 * clearance crosses it. The threshold is a uniform, so the slider moves both
 * without rebuilding the material.
 */
/** Sets a shader uniform in place; the GPU reads it on the next frame. */
function setUniform(uniform: { value: number }, value: number) {
  uniform.value = value
}

function withBelowMarks(material: MeshStandardMaterial, threshold: { value: number }) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFfThreshold = threshold
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute float ${CLEARANCE_ATTRIBUTE};\nvarying float vFfClearance;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvFfClearance = ${CLEARANCE_ATTRIBUTE};`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uFfThreshold;\nvarying float vFfClearance;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float w = fwidth(vFfClearance);
          // Skip faces that straddle the ROI edge, where the value jumps to the sentinel.
          if (vFfClearance < ${OUTSIDE_ROI_MM.toFixed(1)} - 1.0 && w < 0.5) {
            float below = uFfThreshold - vFfClearance;
            if (below > 0.0 && mod(gl_FragCoord.x + gl_FragCoord.y, 9.0) < 2.6) {
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.004, 0.001), 0.6);
            }
            // A hairline: about one pixel wide, softened at its edges.
            float line = 1.0 - smoothstep(0.0, w * 0.75, abs(below));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.003), line * 0.85);
          }
        }`,
      )
  }
  material.customProgramCacheKey = () => 'ff-below-marks'
}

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
  useForgetWhenUnused(props)
  return (
    <div className="viewer">
      {opposingFailed && (
        <div className="viewer-notice">
          <span role="status">The opposing arch could not load.</span>
          {props.onRetryOpposing && (
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              onClick={props.onRetryOpposing}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {loading && (
        <p className="viewer-loading" role="status">
          Loading 3D view…
        </p>
      )}
      <Canvas
        camera={{ fov: FOV_DEG, near: 0.5, far: 5000, up: [0, 1, 0] }}
        dpr={[1, 2]}
        gl={{ alpha: true }}
      >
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
  minClearanceText,
  onOpposingError,
  onReady,
}: HeatmapViewerProps & {
  onOpposingError: (url: string) => void
  onReady: () => void
}) {
  // Presigned MinIO URLs; the engine never Draco/meshopt-compresses, so skip
  // those decoders (drei would otherwise fetch the Draco decoder from a CDN).
  const { scene } = useGLTF(heatmapUrl, false, false)


  // One uniform shared by every material of the scan. Kept in state, not in
  // the memo below, so the materials and the effect always share the same one.
  const [threshold] = useState(() => ({ value: thresholdMm }))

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
      withBelowMarks(material, threshold)
      obj.material = material
      materials.push(material)
    })
    return { geometries, materials }
  }, [scene, threshold])

  // The scan's meshes leave the scene with the viewer; free their GPU copies.
  useEffect(
    () => () => {
      for (const m of materials) m.dispose()
      for (const g of geometries) g.dispose()
    },
    [geometries, materials],
  )

  useEffect(() => {
    onReady()
  }, [onReady, scene])

  // Recolour in place on every threshold change; the meshes are not refetched.
  useLayoutEffect(() => {
    setUniform(threshold, thresholdMm)
    for (const g of geometries) applyHeatmapColors(g, thresholdMm)
  }, [geometries, threshold, thresholdMm])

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
          label={
            minClearanceMm === null
              ? ''
              : `${minClearanceText ?? minClearanceMm.toFixed(2)} mm`
          }
        />
      )}
      <AimCamera roi={roi} toothFdi={toothFdi} />
    </>
  )
}

function Opposing({ url }: { url: string }) {
  const geometry = useLoader(STLLoader, url)
  useEffect(() => () => geometry.dispose(), [geometry])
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

/** The minimum point: a dark pin and balloon 1, the same mark as the report. */
function Pin({ point, label }: { point: Point3; label: string }) {
  return (
    <group position={point}>
      <mesh>
        <sphereGeometry args={[0.22, 24, 16]} />
        <meshStandardMaterial color="#0a0a0a" />
      </mesh>
      <mesh>
        <torusGeometry args={[0.55, 0.07, 8, 40]} />
        <meshBasicMaterial color="#0a0a0a" />
      </mesh>
      <Html position={[0, 0, 0.6]} center className="pin-label">
        <span className="pin-tag">
          <span className="balloon" aria-hidden="true">
            1
          </span>
          {label && <span className="pin-value">{label}</span>}
        </span>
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
