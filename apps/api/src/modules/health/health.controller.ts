import { Public } from '@nestjs/authentication';
import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';

import { type Health, HealthService } from './health.service.js';

/** The only part of the HTTP response this controller writes to. Keeps Express types out. */
interface StatusResponse {
  status(code: number): unknown;
}

@Controller('health')
export class HealthController {
  // @Inject is mandatory on every constructor dependency: the build tools emit no decorator
  // metadata, so NestJS cannot infer a dependency from its type (see eslint-rules/explicit-inject).
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  // Health is the one route every screen polls before any session exists.
  @Public()
  @Get()
  async get(
    @Res({ passthrough: true }) response: StatusResponse,
  ): Promise<Health> {
    const health = await this.health.check();
    // A screen polling this endpoint must be able to tell "server alive, database broken".
    response.status(
      health.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return health;
  }
}
