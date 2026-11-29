import { Module } from '@nestjs/common';

import { SetupController } from './setup.controller.js';
import { SetupService } from './setup.service.js';

/**
 * The first-run setup. Its service is what `npm run seed` rides on for the
 * demo restaurant, so it is exported; the routes are the app's only way in.
 */
@Module({
  controllers: [SetupController],
  providers: [SetupService],
  exports: [SetupService],
})
export class SetupModule {}
