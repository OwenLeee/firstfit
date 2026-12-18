import { Controller, Inject, type MessageEvent, Sse } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import { LiveEvents } from './live-events.service.js';

/** Lab-only stream of case updates. Not part of the OpenAPI document. */
@Controller('events')
export class EventsController {
  constructor(@Inject(LiveEvents) private readonly live: LiveEvents) {}

  @Sse()
  @ApiExcludeEndpoint()
  events(): Observable<MessageEvent> {
    return this.live.stream();
  }
}
