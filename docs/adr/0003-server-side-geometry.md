# 0003. Clearance computed on the server with libigl

## Status

Accepted

## Context

The occlusal clearance is the signed distance from each vertex of the prepared tooth to the opposing arch. Its sign says whether the vertex is above the opposing surface or inside it. The result decides whether a case is flagged, so it must be the same whoever looks at the case, and it must be stored with the case. Scans have hundreds of thousands of vertices, and the opposing scan has open borders where it was cut off.

## Decision

- **The engine computes the clearance** in Python (`services/engine/engine/geometry.py`). trimesh loads the STL files and merges coincident vertices. libigl's `point_mesh_squared_distance` finds the closest point on the opposing arch for every prep vertex inside the region of interest, a sphere sent with the scan. The sign comes from the closest face's normal.
- **Two corrections are made and reported as warnings.** A prep vertex whose closest point lies on the open border of the opposing scan has no opposing surface above it, so it is left out. If the median distance in the region is negative, the opposing normals are taken to be inverted and the sign is flipped.
- **The result is a number and a mesh.** The engine returns the minimum, the point where it occurs and any warnings, and writes a GLB of the prep arch with a `_clearance` value per vertex (`engine/heatmap.py`). The web app colours that mesh in a shader; it does not measure anything.
- **Results are cached by their inputs.** The input hash is the SHA-256 of both meshes' hashes, the region and the algorithm version (`clearance-v3`, in `engine/service.py`). A request with the same inputs returns the stored result and heatmap.

## Consequences

- Every viewer of a case sees the same stored number, and the number is in the event log and on the QC run.
- A test checks the speed: a procedural prep of more than 150,000 vertices must be measured in under 2 seconds locally, 5 seconds in CI (`tests/test_geometry.py`).
- Changing the algorithm means changing `ENGINE_ALGO_VERSION`, so old cached results are not reused.
- The measurement has the limits listed in [Limits](../limits.md): the region is a sphere, not a segmented tooth, so it must be placed clear of the neighbouring teeth; the minimum is one vertex, so noise at that vertex moves it; and the bite is taken as scanned.

## Alternatives considered

- **three-mesh-bvh in the browser.** It would measure on the client with the mesh already loaded. But the result would not be stored with the case, every client would need to load both meshes before seeing a verdict, and the background job that flags a case would have no browser to run in.
- **trimesh's own proximity queries.** trimesh is already used to load meshes, so it would remove a dependency. libigl was chosen for the distance query. No measured comparison of the two is committed to the repo.
