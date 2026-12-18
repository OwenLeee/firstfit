import { Module } from '@nestjs/common';
import { EventsController } from './events.controller.js';
import {
  LIVE_PING_MS,
  LiveEvents,
  PING_INTERVAL_MS,
} from './live-events.service.js';

@Module({
  controllers: [EventsController],
  providers: [
    LiveEvents,
    { provide: LIVE_PING_MS, useValue: PING_INTERVAL_MS },
  ],
  exports: [LiveEvents],
})
export class EventsModule {}
