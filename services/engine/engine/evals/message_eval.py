"""Run the decision message eval set against a drafter and report guardrail results."""

import argparse
import json
import sys
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from engine.messages.drafter import Drafter, MockDrafter, draft_message, drafter_from_env
from engine.messages.schema import DraftRequest, FindingContext

DEFAULT_CASES = Path(__file__).parent / "message_cases.jsonl"


class MessageCaseResult(BaseModel):
    id: str
    source: Literal["llm", "template"]
    attempts: int
    passed: bool
    violations: list[str]
    subject: str
    body: str


class MessageEvalReport(BaseModel):
    mode: Literal["mock", "live"]
    n: int
    guardrail_pass_rate: float
    measurement_cited_rate: float
    guarantee_consequence_rate: float
    fallback_count: int
    cases: list[MessageCaseResult]


def _ratio(num: int, den: int) -> float:
    return round(num / den, 4) if den else 1.0


def run_message_eval(drafter: Drafter, cases_path: Path = DEFAULT_CASES) -> MessageEvalReport:
    rows = [json.loads(line) for line in cases_path.read_text().splitlines() if line.strip()]
    results: list[MessageCaseResult] = []
    passed = cited = guarantee = fallbacks = 0

    for row in rows:
        findings = [FindingContext(**f) for f in row["findings"]]
        resp = draft_message(DraftRequest(findings=findings, language="en"), drafter)
        # The rates describe what the drafter produced, so a template fallback counts against it.
        fallbacks += resp.source == "template"
        ok = resp.source == "llm" and resp.guardrail.passed
        passed += ok
        v = resp.guardrail.violations
        cited += ok or not any(x.startswith("measurement_not_cited") for x in v)
        guarantee += ok or "proceed_consequence_missing_guarantee" not in v
        results.append(
            MessageCaseResult(
                id=row["id"],
                source=resp.source,
                attempts=resp.attempts,
                passed=resp.guardrail.passed,
                violations=v,
                subject=resp.draft.subject,
                body=resp.draft.body,
            )
        )

    n = len(rows)
    return MessageEvalReport(
        mode=drafter.mode,
        n=n,
        guardrail_pass_rate=_ratio(passed, n),
        measurement_cited_rate=_ratio(cited, n),
        guarantee_consequence_rate=_ratio(guarantee, n),
        fallback_count=fallbacks,
        cases=results,
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["mock", "live"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cases", type=Path, default=DEFAULT_CASES)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    drafter = MockDrafter() if args.mode == "mock" else drafter_from_env()
    report = run_message_eval(drafter, args.cases)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(report.model_dump_json(indent=2) + "\n")
    print(
        f"{report.mode} n={report.n} guardrail_pass_rate={report.guardrail_pass_rate} "
        f"measurement_cited_rate={report.measurement_cited_rate} "
        f"guarantee_consequence_rate={report.guarantee_consequence_rate} "
        f"fallback_count={report.fallback_count}"
    )

    if args.check and (report.guardrail_pass_rate != 1.0 or report.fallback_count != 0):
        print("eval check failed", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
