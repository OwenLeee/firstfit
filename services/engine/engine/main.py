from engine.ai import ai_mode
from fastapi import Depends, FastAPI, HTTPException

from engine.geometry import EmptyRoiError
from engine.messages.drafter import Drafter, draft_message, drafter_from_env
from engine.messages.guardrail import check_message
from engine.messages.schema import (
    CheckRequest,
    DraftRequest,
    DraftResponse,
    FindingContext,
    GuardrailResult,
    OPTION_LABELS,
    OptionLabels,
    RenderRequest,
    RenderResponse,
)
from engine.messages.templates import UnknownTemplate, render_template
from engine.rx.extractors import RxExtractor, extractor_from_env
from engine.rx.schema import RxExtractRequest, RxExtractResponse
from engine.rx.service import run_rx_extraction
from engine.rx.validate import FDI_TEETH, FdiTeeth
from engine.rx.vocab import (
    MATERIAL_ABBREVIATIONS,
    MATERIAL_DISPLAY_NAMES,
    MaterialAbbreviations,
    MaterialDisplayNames,
)
from engine.service import ClearanceRequest, ClearanceResponse, run_clearance
from engine.storage import KeyNotFound, Storage, storage_from_env

ai_mode()  # fail at startup on an invalid AI_MODE

app = FastAPI(title="FirstFit Engine")


def get_storage() -> Storage:
    return storage_from_env()


def get_rx_extractor() -> RxExtractor:
    return extractor_from_env()


def get_drafter() -> Drafter:
    return drafter_from_env()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Exists so the material names are published in the OpenAPI document (and contracts).
@app.get("/v1/materials/display-names", response_model=MaterialDisplayNames)
def material_display_names() -> dict[str, str]:
    """How each material is named to a dentist or a technician."""
    return MATERIAL_DISPLAY_NAMES


# Exists so the expansions are published in the OpenAPI document (and contracts).
@app.get("/v1/materials/abbreviations", response_model=MaterialAbbreviations)
def material_abbreviations() -> dict[str, str]:
    """What each material abbreviation in the notes vocabulary stands for."""
    return MATERIAL_ABBREVIATIONS


# Exists so the option labels are published in the OpenAPI document (and contracts).
@app.get("/v1/messages/option-labels", response_model=OptionLabels)
def option_labels() -> dict[str, str]:
    """The label a dentist sees on each decision option."""
    return OPTION_LABELS


# Exists so the tooth numbers are published in the OpenAPI document (and contracts).
@app.get("/v1/rx/teeth", response_model=FdiTeeth)
def fdi_teeth() -> dict[str, list[int]]:
    """Every FDI tooth number an Rx may name."""
    return {"teeth": list(FDI_TEETH)}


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


@app.post("/v1/messages/render", response_model=RenderResponse)
def messages_render(req: RenderRequest):
    try:
        message = render_template(
            req.template_id, req.version, req.language, req.values, req.finding_id
        )
    except UnknownTemplate as e:
        raise HTTPException(status_code=404, detail="unknown template") from e
    finding = FindingContext(
        id=req.finding_id,
        type="clearance",
        tooth_fdi=req.values.tooth_fdi,
        measured_mm=req.values.measured_mm,
        threshold_mm=req.values.threshold_mm,
        material=req.values.material,
    )
    return RenderResponse(message=message, guardrail=check_message(message, [finding]))


@app.post("/v1/messages/draft", response_model=DraftResponse)
def messages_draft(req: DraftRequest, drafter: Drafter = Depends(get_drafter)):
    return draft_message(req, drafter)


@app.post("/v1/messages/check", response_model=GuardrailResult)
def messages_check(req: CheckRequest):
    return check_message(req.message, req.findings)
