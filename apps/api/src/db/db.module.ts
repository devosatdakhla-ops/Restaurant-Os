import { Global, Module } from '@nestjs/common';

import { AppConfig } from '../config/app-config.js';
import { DbContext } from './db-context.js';

@Global()
@Module({
  providers: [
    {
      provide: DbContext,
      inject: [AppConfig],
      useFactory: (config: AppConfig) => DbContext.create(config),
    },
  ],
  exports: [DbContext],
})
export class DbModule {}
