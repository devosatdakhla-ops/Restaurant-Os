import { Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  getOptionsToken,
  getStorageToken,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';

/**
 * The throttler's own guard, with every dependency declared explicitly
 * (the rule of M0-2). The inherited guard cannot be used as it is: it ships
 * CommonJS, and its compiled `design:paramtypes` name ITS copy of
 * `@nestjs/core`'s Reflector — a class whose identity differs from ours
 * under tsx, the dev runner, so the framework cannot resolve the third
 * argument and the app never starts in development. The tests and the
 * production bundle see a single copy and would never notice.
 *
 * The tokens injected here are a string and a symbol, which survive the
 * split, plus our own Reflector — so this subclass resolves everywhere.
 */
@Injectable()
export class LoginThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Inject(getOptionsToken()) options: ThrottlerModuleOptions,
    @Inject(getStorageToken()) storage: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
  ) {
    super(options, storage, reflector);
  }
}
