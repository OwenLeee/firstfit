import type { components, paths } from '@firstfit/contracts/engine';
import { Injectable } from '@nestjs/common';
import createClient, { type Client } from 'openapi-fetch';
import { config } from '../config.js';

export type ClearanceRequest = components['schemas']['ClearanceRequest'];
export type ClearanceResponse = components['schemas']['ClearanceResponse'];
export type RxExtractRequest = components['schemas']['RxExtractRequest'];
export type RxExtractResponse = components['schemas']['RxExtractResponse'];

// A typical arch computes in well under 10 s; anything slower is treated as a
// failed attempt and left to the job's retries.
const ENGINE_TIMEOUT_MS = 60_000;
// The extractor itself gives up after two 10 s model calls.
const RX_TIMEOUT_MS = 30_000;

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
      throw new Error(
        `engine /v1/clearance failed: HTTP ${response.status} ${JSON.stringify(error)}`,
      );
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
      throw new Error(
        `engine /v1/rx/extract failed: HTTP ${response.status} ${JSON.stringify(error)}`,
      );
    }
    return data;
  }
}
