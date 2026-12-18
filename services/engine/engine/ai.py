"""AI mode switch, model ids and the shared Anthropic client factory."""

import os
from typing import Literal

import anthropic

RX_MODEL = "claude-haiku-5-5"
DRAFT_MODEL = "claude-sonnet-5-5"


def ai_mode() -> Literal["mock", "live"]:
    mode = os.environ.get("AI_MODE", "mock")
    if mode not in ("mock", "live"):
        raise ValueError(f"AI_MODE must be 'mock' or 'live', got {mode!r}")
    return mode  # type: ignore[return-value]


def anthropic_client() -> anthropic.Anthropic:
    # Retries are the callers' single explicit retry, never the SDK's.
    return anthropic.Anthropic(timeout=10.0, max_retries=0)
