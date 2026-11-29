import { Module } from '@nestjs/common';

import { ReportsController } from './reports.controller.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

/**
 * وحدةُ التقارير (M3-4): المساراتُ والخدمةُ ومستودعُ القراءة — قراءةٌ فقط
 * عند الطلب، فلا ثقلَ في مسار البيع ولا اعتمادٍ على وحداتٍ أخرى.
 */
@Module({
  controllers: [ReportsController],
  providers: [ReportsService, ReportsRepository],
  exports: [ReportsService],
})
export class ReportsModule {}
