import { Module } from '@nestjs/common';

import { RealtimeService } from './realtime.service.js';

/**
 * The realtime layer: the service the rest of the app sends its events
 * through. Modules that produce events (orders in M2, shifts in M3, the
 * catalog's availability in both roles) import this and call
 * `emitToRoom()`; they never touch the socket server itself.
 *
 * The socket gateway is a provider of the composition, not of this module
 * (M4-1): the branch registers it, the cloud runs without a floor socket —
 * its events go nowhere, which is exactly what a notification without a
 * screen should do (decision A5).
 */
@Module({
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
