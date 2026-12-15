import type { components, paths } from '@firstfit/contracts/engine';
import { Injectable } from '@nestjs/common';
import createClient, { type Client } from 'openapi-fetch';
import { config } from '../config.js';

export type ClearanceRequest = components['schemas']['ClearanceRequest'];
export type ClearanceResponse = components['schemas']['ClearanceResponse'];

// A typical arch computes in well under 10 s; anything slower is treated as a
// failed attempt and left to the job's retries.
const ENGINE_TIMEOUT_MS = 60_000;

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
}
