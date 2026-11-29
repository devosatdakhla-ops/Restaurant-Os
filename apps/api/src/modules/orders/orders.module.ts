import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { PrintingModule } from '../printing/printing.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { ShiftsModule } from '../shifts/shifts.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';

/**
 * The orders of M2-4 through M2-7: the pricing preview, the placed sale with
 * its payments and its invoice number, the parked cart and its lifecycle, and
 * the realtime events of the route map. The audit module rides along so the
 * protected actions verify their approval and write their lines inside their
 * own transactions, and the realtime module carries the events to their rooms.
 * The shifts module (M3-2) answers the selling shift the sale stamps, and
 * the outbox module (M4-4) takes the operations down into the rows that
 * flow up.
 */
@Module({
  imports: [AuditModule, PrintingModule, RealtimeModule, ShiftsModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrdersRepository],
  exports: [OrdersService, OrdersRepository],
})
export class OrdersModule {}
