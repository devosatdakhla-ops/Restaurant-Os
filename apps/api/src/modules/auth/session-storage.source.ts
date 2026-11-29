import { AuthenticationStorage } from '@nestjs/authentication';
import { Inject, Injectable } from '@nestjs/common';

import { DrizzleSessionStore } from './drizzle-session.store.js';

/**
 * Hands the session store to the authentication module, from the constructor
 * of a provider, as the package prescribes. Registration is a side effect of
 * wiring, so the store itself stays a plain class the contract suite can
 * build by hand.
 */
@Injectable()
export class SessionStorageSource {
  constructor(
    @Inject(AuthenticationStorage) storage: AuthenticationStorage,
    @Inject(DrizzleSessionStore) store: DrizzleSessionStore,
  ) {
    storage.registerSource({ sessions: store });
  }
}
