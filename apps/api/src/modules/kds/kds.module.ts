import { Module } from '@nestjs/common';

import { OrdersModule } from '../orders/orders.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { KdsController } from './kds.controller.js';
import { KdsService } from './kds.service.js';

/**
 * The kitchen display and the customer board (M2-7 and M2-8): the fetch
 * points of the queue and the board, and the hands of the kitchen — line
 * states, bump, recall — with the realtime events riding the commits. The
 * orders module lends its repository, the realtime module carries the
 * events to their rooms, and the outbox module (M4-4) takes the kitchen's
 * hands down into the rows that flow up.
 */
@Module({
  imports: [OrdersModule, RealtimeModule],
  controllers: [KdsController],
  providers: [KdsService],
})
export class KdsModule {}
