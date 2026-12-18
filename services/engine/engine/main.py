from engine.ai import ai_mode
from fastapi import Depends, FastAPI, HTTPException

from engine.geometry import EmptyRoiError
from engine.rx.extractors import RxExtractor, extractor_from_env
from engine.rx.schema import RxExtractRequest, RxExtractResponse
from engine.rx.service import run_rx_extraction
from engine.service import ClearanceRequest, ClearanceResponse, run_clearance
from engine.storage import KeyNotFound, Storage, storage_from_env

ai_mode()  # fail at startup on an invalid AI_MODE

app = FastAPI(title="FirstFit Engine")


def get_storage() -> Storage:
    return storage_from_env()


def get_rx_extractor() -> RxExtractor:
    return extractor_from_env()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/clearance", response_model=ClearanceResponse)
def clearance(req: ClearanceRequest, storage: Storage = Depends(get_storage)):
    try:
        return run_clearance(storage, req)
    except KeyNotFound as e:
        raise HTTPException(status_code=404, detail=f"object not found: {e.args[0]}") from e
    except EmptyRoiError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@app.post("/v1/rx/extract", response_model=RxExtractResponse)
def rx_extract(req: RxExtractRequest, extractor: RxExtractor = Depends(get_rx_extractor)):
    return run_rx_extraction(req, extractor)
