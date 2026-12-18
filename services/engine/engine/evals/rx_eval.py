"""Run the Rx extraction eval set against an extractor and report accuracy."""

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel

from engine.rx.extractors import MockRxExtractor, RxExtractor, extractor_from_env
from engine.rx.schema import RxExtractRequest
from engine.rx.service import run_rx_extraction

DEFAULT_CASES = Path(__file__).parent / "rx_cases.jsonl"
LIVE_MIN_MATERIAL_ACCURACY = 0.95


class CaseResult(BaseModel):
    id: str
    expected: dict[str, Any]
    resolved: dict[str, Any]
    issues: list[str]
    ok: bool


class RxEvalReport(BaseModel):
    mode: Literal["mock", "live"]
    model: str | None
    n: int
    material_accuracy: float
    fdi_accuracy: float
    conflict_recall: float
    wrong_high_confidence: int
    unresolved_rate: float
    mean_latency_ms: float
    cases: list[CaseResult]


def _ratio(num: int, den: int) -> float:
    return round(num / den, 4) if den else 1.0


def run_rx_eval(extractor: RxExtractor, cases_path: Path) -> RxEvalReport:
    rows = [json.loads(line) for line in cases_path.read_text().splitlines() if line.strip()]
    results: list[CaseResult] = []
    model: str | None = None
    material_ok = fdi_ok = unresolved = wrong_high = 0
    conflict_expected = conflict_hit = 0
    latency = 0

    for row in rows:
        req = RxExtractRequest(
            structured=row["structured"], notes=row["notes"], case_tooth_fdi=row["case_tooth_fdi"]
        )
        resp = run_rx_extraction(req, extractor)
        model = model or resp.model
        latency += resp.latency_ms
        expected = row["expected"]
        merge = resp.merge

        resolved_material = merge.resolved_material
        fdi_issue = any(i.field == "fdi" for i in merge.issues)
        resolved_fdi = (
            int(merge.fdi.value) if merge.fdi.value is not None and not fdi_issue else None
        )
        has_conflict = any(i.type == "rx_conflict" for i in merge.issues)

        m_ok = resolved_material == expected["material"]
        material_ok += m_ok
        fdi_ok += resolved_fdi == expected["fdi"]
        unresolved += resolved_material is None
        if resolved_material is not None and resolved_material != expected["material"]:
            wrong_high += 1
        if expected["conflict"]:
            conflict_expected += 1
            conflict_hit += has_conflict

        results.append(
            CaseResult(
                id=row["id"],
                expected=expected,
                resolved={"material": resolved_material, "fdi": resolved_fdi},
                issues=[f"{i.type}:{i.field}" for i in merge.issues],
                ok=m_ok and (has_conflict or not expected["conflict"]),
            )
        )

    n = len(rows)
    return RxEvalReport(
        mode=extractor.mode,
        model=model,
        n=n,
        material_accuracy=_ratio(material_ok, n),
        fdi_accuracy=_ratio(fdi_ok, n),
        conflict_recall=_ratio(conflict_hit, conflict_expected),
        wrong_high_confidence=wrong_high,
        unresolved_rate=_ratio(unresolved, n),
        mean_latency_ms=round(latency / n, 1) if n else 0.0,
        cases=results,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["mock", "live"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cases", type=Path, default=DEFAULT_CASES)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    extractor = MockRxExtractor() if args.mode == "mock" else extractor_from_env()
    report = run_rx_eval(extractor, args.cases)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(report.model_dump_json(indent=2) + "\n")
    print(
        f"{report.mode} n={report.n} material_accuracy={report.material_accuracy} "
        f"fdi_accuracy={report.fdi_accuracy} conflict_recall={report.conflict_recall} "
        f"wrong_high_confidence={report.wrong_high_confidence} "
        f"unresolved_rate={report.unresolved_rate}"
    )

    if args.check:
        failed = report.wrong_high_confidence > 0 or report.conflict_recall < 1.0
        if args.mode == "live" and report.material_accuracy < LIVE_MIN_MATERIAL_ACCURACY:
            failed = True
        if failed:
            print("eval check failed", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
