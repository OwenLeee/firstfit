import {
  Inject,
  Injectable,
  type MessageEvent,
  type OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import {
  interval,
  map,
  merge,
  type Observable,
  Subject,
  takeUntil,
} from 'rxjs';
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
export class LiveEvents implements OnModuleDestroy {
  private readonly bus = new Subject<LiveEvent>();
  private readonly closing = new Subject<void>();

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

  /**
   * On shutdown, ends every open stream, which never ends by itself, so each
   * client gets a finished response rather than a dropped connection.
   */
  async onModuleDestroy(): Promise<void> {
    this.closing.next();
    this.closing.complete();
    // One turn of the event loop, so the ended responses are written before
    // the server force-closes the connections that are left.
    await new Promise((resolve) => setImmediate(resolve));
  }

  /** The bus as SSE messages, plus a ping so idle connections stay open through proxies. */
  stream(): Observable<MessageEvent> {
    return merge(
      this.bus.pipe(
        map((e): MessageEvent => ({
          type: e.type,
          data: { caseId: e.caseId, status: e.status },
        })),
      ),
      interval(this.pingMs).pipe(
        map((): MessageEvent => ({ type: 'ping', data: {} })),
      ),
    ).pipe(takeUntil(this.closing));
  }
}
