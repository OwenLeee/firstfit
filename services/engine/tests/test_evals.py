from pathlib import Path

from engine.evals.rx_eval import run_rx_eval
from engine.rx.extractors import MockRxExtractor

CASES = Path(__file__).parent.parent / "engine" / "evals" / "rx_cases.jsonl"


def test_rx_eval_mock_gates():
    report = run_rx_eval(MockRxExtractor(), CASES)
    assert report.n == 30
    assert report.wrong_high_confidence == 0
    assert report.conflict_recall == 1.0
