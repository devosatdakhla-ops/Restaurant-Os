import { Public } from '@nestjs/authentication';
import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import {
  type SetupRequest,
  setupRequestSchema,
  type SetupResponse,
  setupResponseSchema,
  type SetupStatusResponse,
  setupStatusResponseSchema,
} from '@ros/shared/schemas/setup';

import { parseBody } from '../../common/http/parse-body.js';
import { SetupService } from './setup.service.js';

/**
 * The first-run setup routes, both public: no session exists before a
 * restaurant does. The status answers every time, for a screen that needs to
 * know whether to show the setup form or the sign-in; the setup itself runs
 * once ever, and refuses to run again.
 *
 * A cloud server is reachable by the whole internet before its owner exists:
 * whoever posts first would claim the tenant and become its owner. So on the
 * cloud role the setup itself is loopback-only — the operator runs it over an
 * SSH tunnel (`ssh -L 3000:localhost:3000 …`, docs/deployment.md), exactly as
 * a branch binds from its own machine. The branch keeps it open on the LAN:
 * the cashier tablet may be the first device to reach a fresh install there.
 *
 * The body follows the role (M4-1): a branch asks for the branch's name and
 * code, the cloud asks for the tenant and its owner only — its branches are
 * born through pairing.
 */
@Controller('setup')
export class SetupController {
  constructor(@Inject(SetupService) private readonly setup: SetupService) {}

  @Public()
  @Get('status')
  async status(): Promise<SetupStatusResponse> {
    return setupStatusResponseSchema.parse(await this.setup.status());
  }

  @Public()
  @Post()
  async setUp(@Body() body: unknown): Promise<SetupResponse> {
    const input: SetupRequest = parseBody(setupRequestSchema, body);
    return setupResponseSchema.parse(await this.setup.setUp(input));
  }
}
