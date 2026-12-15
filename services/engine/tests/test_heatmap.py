import json
import struct

import numpy as np

from engine.fixtures import make_procedural_case
from engine.geometry import compute_clearance, roi_mask_from_sphere
from engine.heatmap import export_heatmap_glb


def _case_distances():
    case = make_procedural_case(1.0)
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    result = compute_clearance(case.prep, case.opposing, mask)
    return case.prep, result.distances


def _parse_glb(data: bytes):
    magic, version, _total = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67  # "glTF"
    assert version == 2
    json_len, json_type = struct.unpack_from("<II", data, 12)
    assert json_type == 0x4E4F534A  # "JSON"
    gltf = json.loads(data[20 : 20 + json_len])
    bin_start = 20 + json_len
    bin_len, bin_type = struct.unpack_from("<II", data, bin_start)
    assert bin_type == 0x004E4942  # "BIN\0"
    binary = data[bin_start + 8 : bin_start + 8 + bin_len]
    return gltf, binary


def _clearance_accessor_values(data: bytes):
    gltf, binary = _parse_glb(data)
    primitive = gltf["meshes"][0]["primitives"][0]
    accessor = gltf["accessors"][primitive["attributes"]["_clearance"]]
    view = gltf["bufferViews"][accessor["bufferView"]]
    start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    count = accessor["count"]
    values = np.frombuffer(binary, dtype="<f4", count=count, offset=start)
    return accessor, values


def test_glb_has_clearance_attribute():
    prep, distances = _case_distances()
    gltf, _ = _parse_glb(export_heatmap_glb(prep, distances))
    attributes = gltf["meshes"][0]["primitives"][0]["attributes"]
    assert "_clearance" in attributes
    accessor = gltf["accessors"][attributes["_clearance"]]
    assert accessor["count"] == len(prep.vertices)


def test_glb_has_position_and_normal():
    prep, distances = _case_distances()
    gltf, _ = _parse_glb(export_heatmap_glb(prep, distances))
    attributes = gltf["meshes"][0]["primitives"][0]["attributes"]
    assert set(attributes) >= {"POSITION", "NORMAL", "_clearance"}
    assert gltf["accessors"][attributes["NORMAL"]]["count"] == len(prep.vertices)


def test_glb_values_roundtrip():
    prep, distances = _case_distances()
    accessor, values = _clearance_accessor_values(export_heatmap_glb(prep, distances))
    assert accessor["componentType"] == 5126  # FLOAT
    assert np.allclose(values, distances)
