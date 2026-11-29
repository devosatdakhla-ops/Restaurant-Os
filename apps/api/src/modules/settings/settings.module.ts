import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { SettingsController } from './settings.controller.js';
import { SettingsRepository } from './settings.repository.js';
import { SettingsService } from './settings.service.js';
import { UploadsService } from './uploads.service.js';

/**
 * The branch settings of M1-5: the branch's identity and invoice texts, the
 * tender types, the printers, the kitchen screens, and the uploads. The audit
 * module rides along so every write commits its audit line in the write's own
 * transaction — the upload's too, whose line commits after its file does, and
 * whose file is removed when the line cannot.
 */
@Module({
  imports: [AuditModule],
  controllers: [SettingsController],
  providers: [SettingsService, SettingsRepository, UploadsService],
})
export class SettingsModule {}
