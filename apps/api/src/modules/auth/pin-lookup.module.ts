import { Module } from '@nestjs/common';

import { PinLookupKeyService } from './pin-lookup.js';

/**
 * The PIN lookup key both sign-in and the approval helper digest with. A
 * module of its own so AuthModule and AuditModule share it without importing
 * each other: auth provides sign-in to the app, audit provides the approval,
 * and the two must never depend in a cycle.
 */
@Module({ providers: [PinLookupKeyService], exports: [PinLookupKeyService] })
export class PinLookupModule {}
