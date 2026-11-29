import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type BoardDto,
  boardSchema,
  type BumpInput,
  type BumpResponseDto,
  bumpResponseSchema,
  bumpSchema,
  type KdsQueueQuery,
  kdsQueueQuerySchema,
  type KdsScreenInfoDto,
  kdsScreenInfoSchema,
  type LinePatchInput,
  linePatchSchema,
} from '@ros/shared/schemas/kds';
import {
  type OrderDto,
  type OrderListDto,
  orderListSchema,
} from '@ros/shared/schemas/orders';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { OrdersService } from '../orders/orders.service.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { KdsService } from './kds.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseId(id: string): string {
  // A malformed id is not a row that exists: it is a request the client got
  // wrong, and the validation code says so before the database is asked.
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(ERROR_CODES.validationFailed, 'The id is not a UUID', {
      details: { id },
    });
  }
  return id;
}

/**
 * The kitchen routes (M2-7 and M2-8), per the route map (plan §5.7): the
 * queue and the board behind `kds.read`, and the hands of the kitchen —
 * line states, bump, recall — behind `kds.write`. Every action answers the
 * order after the act, and the realtime events ride with the transaction's
 * commit, not inside it.
 */
@Controller()
export class KdsController {
  constructor(
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(KdsService) private readonly kds: KdsService,
  ) {}

  @Can(PermissionPolicy, 'kds.read')
  @Get('kds/orders')
  async kitchenQueue(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<OrderListDto> {
    const parsed: KdsQueueQuery =
      query === undefined ||
      query === null ||
      Object.keys(query as object).length === 0
        ? { stationId: 'all' }
        : parseBody(kdsQueueQuerySchema, query);
    return orderListSchema.parse(
      await this.orders.listKitchenOrders(user, parsed.stationId),
    );
  }

  @Can(PermissionPolicy, 'kds.read')
  @Get('board')
  async board(@CurrentUser() user: AuthUser): Promise<BoardDto> {
    return boardSchema.parse(await this.orders.boardOfBranch(user));
  }

  /**
   * هويةُ شاشة المطبخ من جهازها (M2-17): خلف `kds.read` لأن الشاشة تُعرّف
   * نفسها بها — ومسارات `/kds-devices` الإدارية خلف `branch.write` لا يملكه
   * المطبخ. الغائبُ والأجنبي رفضٌ واحد يخفي المعرّفات.
   */
  @Can(PermissionPolicy, 'kds.read')
  @Get('kds/devices/:deviceId')
  async screenInfo(
    @CurrentUser() user: AuthUser,
    @Param('deviceId') rawDeviceId: string,
  ): Promise<KdsScreenInfoDto> {
    const deviceId = parseId(rawDeviceId);
    return kdsScreenInfoSchema.parse(await this.kds.screenInfo(user, deviceId));
  }

  /** يغيّر حالة سطرٍ إلى تحضير أو جهوز، فالطلب يستعد ويجهز مع أسطره. */
  @Can(PermissionPolicy, 'kds.write')
  @HttpCode(200)
  @Patch('orders/:id/lines/:lineId')
  async patchLine(
    @CurrentUser() user: AuthUser,
    @Param('id') rawOrderId: string,
    @Param('lineId') rawLineId: string,
    @Body() body: unknown,
  ): Promise<OrderDto> {
    const orderId = parseId(rawOrderId);
    const lineId = parseId(rawLineId);
    const input: LinePatchInput = parseBody(linePatchSchema, body);
    return this.kds.patchLine(user, orderId, lineId, input);
  }

  /** يسقط كل سطور طلبٍ بعينه، أو كل ما تعده محطةٌ بعينها. */
  @Can(PermissionPolicy, 'kds.write')
  @HttpCode(200)
  @Post('kds/bump')
  async bump(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<BumpResponseDto> {
    const input: BumpInput = parseBody(bumpSchema, body);
    return bumpResponseSchema.parse(await this.kds.bump(user, input));
  }

  /** يعيد آخر سطرٍ أُسقط إلى العمل، ويصحّح الطلبَ إن جهاز بذلك الإسقاط. */
  @Can(PermissionPolicy, 'kds.write')
  @HttpCode(200)
  @Post('kds/recall')
  async recall(@CurrentUser() user: AuthUser): Promise<OrderDto> {
    return this.kds.recall(user);
  }
}
