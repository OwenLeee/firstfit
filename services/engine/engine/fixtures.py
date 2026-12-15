"""Procedural known-answer dental fixtures: four sphere "teeth" per arch."""

import argparse
import json
from dataclasses import dataclass
from pathlib import Path

import trimesh

from engine.geometry import Roi

TOOTH_X = (-13.5, -4.5, 4.5, 13.5)
PREP_X = 4.5
TOOTH_RADIUS_MM = 4.0
NEIGHBOUR_Z = 8.3


@dataclass
class ProceduralCase:
    prep: trimesh.Trimesh
    opposing: trimesh.Trimesh
    roi: Roi
    expected_min_mm: float


def _arch(zs: list[float], subdivisions: int) -> trimesh.Trimesh:
    spheres = []
    for x, z in zip(TOOTH_X, zs):
        s = trimesh.creation.icosphere(subdivisions=subdivisions, radius=TOOTH_RADIUS_MM)
        s.apply_translation((x, 0.0, z))
        spheres.append(s)
    return trimesh.util.concatenate(spheres)


def make_procedural_case(gap_mm: float, subdivisions: int = 5) -> ProceduralCase:
    opposing_z = [8.0 + gap_mm if x == PREP_X else NEIGHBOUR_Z for x in TOOTH_X]
    return ProceduralCase(
        prep=_arch([0.0] * len(TOOTH_X), subdivisions),
        opposing=_arch(opposing_z, subdivisions),
        roi=Roi(center=(PREP_X, 0.0, 0.0), radius_mm=4.2),
        expected_min_mm=gap_mm,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Write a procedural fixture case")
    parser.add_argument("--gap", type=float, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    case = make_procedural_case(args.gap)
    args.out.mkdir(parents=True, exist_ok=True)
    case.prep.export(args.out / "prep.stl")
    case.opposing.export(args.out / "opposing.stl")
    meta = {
        "roi": case.roi.model_dump(),
        "toothFdi": 36,
        "source": "procedural",
        "expectedMinMm": case.expected_min_mm,
    }
    (args.out / "case.json").write_text(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
