import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogRepository } from './catalog.repository.js';
import { CatalogService } from './catalog.service.js';

/**
 * The catalog management of M1-2: tax rates, kitchen stations and menu
 * categories. The audit module rides along so every write commits its audit
 * line in the write's own transaction.
 */
@Module({
  imports: [AuditModule, RealtimeModule],
  controllers: [CatalogController],
  providers: [CatalogService, CatalogRepository],
  // The adoption of M4-6 reads and writes the catalog from the sync side,
  // so the repository leaves this module.
  exports: [CatalogRepository],
})
export class CatalogModule {}
