import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { PrintingController } from './printing.controller.js';
import { PrintingRepository } from './printing.repository.js';
import { PrintingService } from './printing.service.js';

/**
 * The printing of M2-12: the permanent queue of print jobs, the one worker
 * with its exponential retries, the cash drawer kick riding the cash sale,
 * and the reprint with its approval and audit line. The audit module rides
 * for the approval and the line, and the realtime module carries
 * `print.status` to the cashier. The orders repository joins as a provider —
 * it is stateless, and importing its module would tie the queue to the
 * orders module for one read.
 */
@Module({
  imports: [AuditModule, RealtimeModule],
  controllers: [PrintingController],
  providers: [PrintingService, PrintingRepository, OrdersRepository],
  exports: [PrintingService],
})
export class PrintingModule {}
