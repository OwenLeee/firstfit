import { Html, OrbitControls, useGLTF } from '@react-three/drei'
import { Canvas, useLoader, useThree } from '@react-three/fiber'
import { Suspense, useLayoutEffect, useMemo } from 'react'
import {
  Box3,
  type BufferGeometry,
  Mesh,
  MeshStandardMaterial,
  Sphere,
  Vector3,
} from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { applyHeatmapColors, OUTSIDE_ROI_MM } from './heatmap-colors'

export type Point3 = [number, number, number]

export interface HeatmapViewerProps {
  /** Presigned URL of the prep-arch GLB carrying `_clearance` per vertex. */
  heatmapUrl: string
  /** Presigned URL of the opposing-arch STL, or null if there is none. */
  opposingUrl: string | null
  thresholdMm: number
  /** Location of the minimum (mm, prep mesh frame); null shows no pin. */
  minPoint: Point3 | null
  showOpposing: boolean
}

// Dental scans are Z-up (occlusal axis); three.js defaults to Y-up.
const UP = new Vector3(0, 0, 1)

/**
 * 3D clearance heatmap. The GLB and STL are rendered as-is in their shared
 * scan frame (mm), never re-centred, so `minPoint` lands where the engine
 * measured it.
 */
export function HeatmapViewer(props: HeatmapViewerProps) {
  return (
    <div className="viewer">
      <Canvas
        camera={{ fov: 35, near: 0.5, far: 5000, up: UP.toArray() }}
        dpr={[1, 2]}
      >
        <color attach="background" args={['#f4f5f7']} />
        <hemisphereLight args={['#ffffff', '#8a8f99', 1.6]} />
        <directionalLight position={[20, -40, 60]} intensity={1.6} />
        {/* An <Html> fallback here would unmount its own React root mid-render. */}
        <Suspense fallback={null}>
          <Scene {...props} />
        </Suspense>
      </Canvas>
    </div>
  )
}

function Scene({
  heatmapUrl,
  opposingUrl,
  thresholdMm,
  minPoint,
  showOpposing,
}: HeatmapViewerProps) {
  // Presigned MinIO URLs; the engine never Draco/meshopt-compresses, so skip
  // those decoders (drei would otherwise fetch the Draco decoder from a CDN).
  const { scene } = useGLTF(heatmapUrl, false, false)

  const { geometries, bounds, minMm } = useMemo(() => {
    const geometries: BufferGeometry[] = []
    scene.traverse((obj) => {
      if (!(obj instanceof Mesh)) return
      const geometry = obj.geometry as BufferGeometry
      if (!geometry.getAttribute('_clearance')) return
      geometries.push(geometry)
      obj.material = new MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.65,
        metalness: 0,
      })
    })
    const bounds = new Box3().setFromObject(scene).getBoundingSphere(new Sphere())
    let minMm = Infinity
    for (const g of geometries) {
      const c = g.getAttribute('_clearance')
      for (let i = 0; i < c.count; i++) {
        const d = c.getX(i)
        if (d < OUTSIDE_ROI_MM && d < minMm) minMm = d
      }
    }
    return { geometries, bounds, minMm }
  }, [scene])

  // Recolour in place on every threshold change; the meshes are not refetched.
  useLayoutEffect(() => {
    for (const g of geometries) applyHeatmapColors(g, thresholdMm)
  }, [geometries, thresholdMm])

  const target = useMemo(
    () => (minPoint ? new Vector3(...minPoint) : bounds.center.clone()),
    [minPoint, bounds],
  )

  return (
    <>
      <primitive object={scene} />
      {opposingUrl && showOpposing && <Opposing url={opposingUrl} />}
      {minPoint && Number.isFinite(minMm) && (
        <Pin point={minPoint} label={`${minMm.toFixed(2)} mm`} />
      )}
      <AimCamera target={target} distance={Math.max(bounds.radius, 5) * 1.5} />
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

/** Places the camera on the buccal side, slightly above, looking at `target`. */
function AimCamera({ target, distance }: { target: Vector3; distance: number }) {
  const camera = useThree((s) => s.camera)
  useLayoutEffect(() => {
    camera.up.copy(UP)
    camera.position.set(
      target.x,
      target.y - distance,
      target.z + distance * 0.45,
    )
    camera.lookAt(target)
  }, [camera, target, distance])
  return <OrbitControls makeDefault target={target} />
}
