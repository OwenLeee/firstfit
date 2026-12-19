import time

from engine.rx.extractors import RxExtractor
from engine.rx.merge import merge_rx
from engine.rx.schema import RxExtractRequest, RxExtractResponse, RxIssue
from engine.rx.validate import validate_llm_output
from engine.rx.vocab import find_material_mention_spans


def run_rx_extraction(req: RxExtractRequest, extractor: RxExtractor) -> RxExtractResponse:
    t0 = time.perf_counter()
    if req.notes.strip() == "":
        result = None
    else:
        result = extractor.extract(req.notes)

    output = None
    dropped: list[str] = []
    failed = False
    error = None
    if result is not None:
        if result.output is None:
            failed, error = True, result.error or "extraction failed"
        else:
            output, dropped = validate_llm_output(result.output, req.notes)

    merge = merge_rx(req.structured, output, req.case_tooth_fdi, notes=req.notes)
    if failed and merge.resolved_material is None:
        merge.issues.append(
            RxIssue(type="rx_low_confidence", field="material", detail=f"extraction failed: {error}")
        )
    return RxExtractResponse(
        status="failed" if failed else "done",
        mode=extractor.mode,
        model=result.model if result else None,
        llm_output=output,
        dropped_fields=dropped,
        merge=merge,
        latency_ms=int((time.perf_counter() - t0) * 1000),
        input_tokens=result.input_tokens if result else None,
        output_tokens=result.output_tokens if result else None,
        attempts=result.attempts if result else 0,
        error=error,
        material_mentions=find_material_mention_spans(req.notes),
    )
