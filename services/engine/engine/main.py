from fastapi import Depends, FastAPI, HTTPException

from engine.geometry import EmptyRoiError
from engine.service import ClearanceRequest, ClearanceResponse, run_clearance
from engine.storage import KeyNotFound, Storage, storage_from_env

app = FastAPI(title="FirstFit Engine")


def get_storage() -> Storage:
    return storage_from_env()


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
