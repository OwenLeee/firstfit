import type { components, paths } from '@firstfit/contracts/engine';
import { Injectable } from '@nestjs/common';
import createClient, { type Client } from 'openapi-fetch';
import { config } from '../config.js';
import { engineError } from './engine-error.js';

export type ClearanceRequest = components['schemas']['ClearanceRequest'];
export type ClearanceResponse = components['schemas']['ClearanceResponse'];
export type RxExtractRequest = components['schemas']['RxExtractRequest'];
export type RxExtractResponse = components['schemas']['RxExtractResponse'];
export type RenderRequest = components['schemas']['RenderRequest'];
export type RenderResponse = components['schemas']['RenderResponse'];
export type DraftRequest = components['schemas']['DraftRequest'];
export type DraftResponse = components['schemas']['DraftResponse'];
export type CheckRequest = components['schemas']['CheckRequest'];
export type GuardrailResult = components['schemas']['GuardrailResult'];
export type FindingContext = components['schemas']['FindingContext'];
export type DecisionDraft = components['schemas']['DecisionDraft'];

// A typical arch computes in well under 10 s; anything slower is treated as a
// failed attempt and left to the job's retries.
const ENGINE_TIMEOUT_MS = 60_000;
// The extractor itself gives up after two 10 s model calls.
const RX_TIMEOUT_MS = 30_000;
// The drafter, like the extractor, gives up after two model calls.
const DRAFT_TIMEOUT_MS = 30_000;
// Template rendering and the guardrail check are rule-based, no model call.
const MESSAGE_TIMEOUT_MS = 10_000;

/** Typed HTTP client for the geometry engine. Injectable so tests can stub it. */
@Injectable()
export class EngineClient {
  private readonly client: Client<paths>;

  constructor() {
    this.client = createClient<paths>({ baseUrl: config.engineUrl });
  }

  async clearance(req: ClearanceRequest): Promise<ClearanceResponse> {
    const { data, error, response } = await this.client.POST('/v1/clearance', {
      body: req,
      signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS),
    });
    if (!data) {
      throw engineError('/v1/clearance', response.status, error);
    }
    // openapi-fetch's response typing widens tuples to arrays; restore the [x, y, z] shape.
    const [x, y, z] = data.min_point;
    return { ...data, min_point: [x, y, z] };
  }

  async rxExtract(req: RxExtractRequest): Promise<RxExtractResponse> {
    const { data, error, response } = await this.client.POST('/v1/rx/extract', {
      body: req,
      signal: AbortSignal.timeout(RX_TIMEOUT_MS),
    });
    if (!data) {
      throw engineError('/v1/rx/extract', response.status, error);
    }
    return data;
  }

  /** Renders an approved template and checks it against the guardrail. */
  async renderMessage(req: RenderRequest): Promise<RenderResponse> {
    const { data, error, response } = await this.client.POST(
      '/v1/messages/render',
      { body: req, signal: AbortSignal.timeout(MESSAGE_TIMEOUT_MS) },
    );
    if (!data) {
      throw engineError('/v1/messages/render', response.status, error);
    }
    return data;
  }

  /** Drafts a dentist message for a technician to review. */
  async draftMessage(req: DraftRequest): Promise<DraftResponse> {
    const { data, error, response } = await this.client.POST(
      '/v1/messages/draft',
      { body: req, signal: AbortSignal.timeout(DRAFT_TIMEOUT_MS) },
    );
    if (!data) {
      throw engineError('/v1/messages/draft', response.status, error);
    }
    return data;
  }

  /** Runs the guardrail on a message as it will be sent. */
  async checkMessage(req: CheckRequest): Promise<GuardrailResult> {
    const { data, error, response } = await this.client.POST(
      '/v1/messages/check',
      { body: req, signal: AbortSignal.timeout(MESSAGE_TIMEOUT_MS) },
    );
    if (!data) {
      throw engineError('/v1/messages/check', response.status, error);
    }
    return data;
  }
}
