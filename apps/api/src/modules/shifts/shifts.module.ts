import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { PrintingModule } from '../printing/printing.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { ShiftsController } from './shifts.controller.js';
import { ShiftsRepository } from './shifts.repository.js';
import { ShiftsService } from './shifts.service.js';

/**
 * وحدةُ الورديات (M3-2 وM3-3): المساراتُ والخدمةُ ومستودعُ القراءة، مع
 * الموافقة والسجلّ والبثّ اللحظي من وحداتها، وطباعةُ نبضة الدرج من وحدة
 * الطباعة — بعد تثبيت الحركة لا داخلها — ووحدةُ الصندوق (M4-4) تأخذ
 * حركاتِ الورديات إلى الصفوف التي تصعد.
 */
@Module({
  imports: [AuditModule, PrintingModule, RealtimeModule],
  controllers: [ShiftsController],
  providers: [ShiftsService, ShiftsRepository],
  exports: [ShiftsService],
})
export class ShiftsModule {}
