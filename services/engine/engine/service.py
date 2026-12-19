"""Clearance orchestration with a content-addressed result cache."""

import hashlib
import json
import time

from pydantic import BaseModel

from engine.geometry import Roi, compute_clearance, load_mesh, roi_mask_from_sphere
from engine.heatmap import export_heatmap_glb
from engine.storage import KeyNotFound, Storage

ENGINE_ALGO_VERSION = "clearance-v3"


class ClearanceRequest(BaseModel):
    prep_key: str
    opposing_key: str
    roi: Roi


class ClearanceResponse(BaseModel):
    input_hash: str
    min_clearance_mm: float
    min_point: tuple[float, float, float]
    roi_vertex_count: int
    heatmap_key: str
    elapsed_ms: int
    cached: bool
    warnings: list[str]


def canonical_json(roi: Roi) -> str:
    return json.dumps(roi.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))


def _sha256(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def compute_input_hash(prep_bytes: bytes, opp_bytes: bytes, roi: Roi) -> str:
    h = hashlib.sha256()
    h.update(_sha256(prep_bytes))
    h.update(_sha256(opp_bytes))
    h.update(canonical_json(roi).encode())
    h.update(ENGINE_ALGO_VERSION.encode())
    return h.hexdigest()


def run_clearance(storage: Storage, req: ClearanceRequest) -> ClearanceResponse:
    start = time.perf_counter()
    prep_bytes = storage.get(req.prep_key)
    opp_bytes = storage.get(req.opposing_key)
    input_hash = compute_input_hash(prep_bytes, opp_bytes, req.roi)
    json_key = f"qc/{input_hash}.json"
    glb_key = f"qc/{input_hash}.glb"

    try:
        stored = ClearanceResponse.model_validate_json(storage.get(json_key))
        if storage.exists(glb_key):
            return stored.model_copy(update={"cached": True})
    except KeyNotFound:
        pass

    prep = load_mesh(prep_bytes)
    opposing = load_mesh(opp_bytes)
    result = compute_clearance(prep, opposing, roi_mask_from_sphere(prep.vertices, req.roi))
    storage.put(glb_key, export_heatmap_glb(prep, result.distances), "model/gltf-binary")

    response = ClearanceResponse(
        input_hash=input_hash,
        min_clearance_mm=result.min_mm,
        min_point=result.min_point,
        roi_vertex_count=result.roi_vertex_count,
        heatmap_key=glb_key,
        elapsed_ms=int((time.perf_counter() - start) * 1000),
        cached=False,
        warnings=result.warnings,
    )
    storage.put(json_key, response.model_dump_json().encode(), "application/json")
    return response
