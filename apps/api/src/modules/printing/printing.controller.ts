import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type PrintJobDto,
  type PrintJobListDto,
  printJobListSchema,
  type ReprintInput,
  reprintSchema,
} from '@ros/shared/schemas/printing';
import { z } from 'zod';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { PrintingService } from './printing.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseId(id: string): string {
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(ERROR_CODES.validationFailed, 'The id is not a UUID', {
      details: { id },
    });
  }
  return id;
}

/**
 * The printing routes of M2-12, per the route map (plan §5.7): the reprint on
 * `orders.reprint` with its approval PIN, the test page on the settings'
 * `branch.write`, and the queue's read on `orders.read`. Every action
 * answers the job it created, and the worker carries its states to the
 * cashier through `print.status`.
 */
@Controller()
export class PrintingController {
  constructor(
    @Inject(PrintingService) private readonly printing: PrintingService,
  ) {}

  /** يعيد طباعة فاتورة طلبٍ بموافقة صاحب `orders.reprint`. */
  @Can(PermissionPolicy, 'orders.reprint')
  @HttpCode(200)
  @Post('orders/:id/reprint')
  async reprint(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<PrintJobDto> {
    const id = parseId(rawId);
    const input: ReprintInput = parseBody(reprintSchema, body);
    return this.printing.reprint(user, id, input.approval);
  }

  /** يطبع صفحة اختبارٍ على طابعةٍ بعينها، بمفتاح الإعدادات. */
  @Can(PermissionPolicy, 'branch.write')
  @HttpCode(200)
  @Post('printers/:id/test')
  async testPage(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<PrintJobDto> {
    const id = parseId(rawId);
    return this.printing.enqueueTest(user, id);
  }

  /** طابورُ الطباعة وحالاته، الأحدث أولاً بعددٍ محدود. */
  @Can(PermissionPolicy, 'orders.read')
  @Get('print-jobs')
  async listJobs(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<PrintJobListDto> {
    // السؤال حدُّ العدد فقط، ومحدودٌ بذاته — فلا قائمةَ بلا سقف.
    if (
      query !== undefined &&
      query !== null &&
      Object.keys(query as object).length > 0
    ) {
      const parsed = z.object({ limit: z.string() }).strict().safeParse(query);
      if (!parsed.success) {
        throw new AppError(ERROR_CODES.validationFailed, 'Invalid list query', {
          details: { query },
        });
      }
    }
    return printJobListSchema.parse(await this.printing.listJobs(user, 50));
  }
}
