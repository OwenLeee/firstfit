"""GLB export of the prep arch with per-vertex clearance for heatmap rendering."""

import numpy as np
import trimesh


def export_heatmap_glb(prep: trimesh.Trimesh, distances: np.ndarray) -> bytes:
    """Return a GLB whose single mesh carries `_clearance` per prep vertex.

    Vertex order matches `prep.vertices` (process=False), so the accessor count
    equals the prep vertex count and index i holds the distance of vertex i.
    """
    mesh = trimesh.Trimesh(vertices=prep.vertices, faces=prep.faces, process=False)
    _ = mesh.vertex_normals  # trimesh exports NORMAL only once normals are cached
    mesh.vertex_attributes["_clearance"] = np.asarray(distances, dtype=np.float32)
    return mesh.export(file_type="glb")
