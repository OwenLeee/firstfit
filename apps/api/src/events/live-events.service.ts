import {
  Inject,
  Injectable,
  type MessageEvent,
  Optional,
} from '@nestjs/common';
import { interval, map, merge, type Observable, Subject } from 'rxjs';
import type { CaseStatus } from '../generated/prisma/enums.js';

/** What lab pages are told: a case changed, and the status it now has. */
export type LiveEvent = {
  type: 'case.updated';
  caseId: string;
  status: CaseStatus;
};

export const PING_INTERVAL_MS = 15_000;
/** Overrides PING_INTERVAL_MS, e.g. for a test that waits for a ping. */
export const LIVE_PING_MS = Symbol('LIVE_PING_MS');

/** In-process bus behind GET /events. Events are not stored: a client that reconnects refetches. */
@Injectable()
export class LiveEvents {
  private readonly bus = new Subject<LiveEvent>();

  constructor(
    @Optional()
    @Inject(LIVE_PING_MS)
    private readonly pingMs: number = PING_INTERVAL_MS,
  ) {}

  /** Whether any client is subscribed. A closed connection unsubscribes. */
  get listening(): boolean {
    return this.bus.observed;
  }

  publish(e: LiveEvent): void {
    this.bus.next(e);
  }

  /** The bus as SSE messages, plus a ping so idle connections stay open through proxies. */
  stream(): Observable<MessageEvent> {
    return merge(
      this.bus.pipe(
        map(
          (e): MessageEvent => ({
            type: e.type,
            data: { caseId: e.caseId, status: e.status },
          }),
        ),
      ),
      interval(this.pingMs).pipe(
        map((): MessageEvent => ({ type: 'ping', data: {} })),
      ),
    );
  }
}
