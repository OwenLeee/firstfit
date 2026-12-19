import type { NestApplicationOptions } from '@nestjs/common';

/** Options the API is created with; tests that boot the app use them too. */
export const APP_OPTIONS: NestApplicationOptions = {
  // On close, end connections still open (keep-alive sockets, a request in
  // flight) instead of waiting for clients to drop them.
  forceCloseConnections: true,
};
