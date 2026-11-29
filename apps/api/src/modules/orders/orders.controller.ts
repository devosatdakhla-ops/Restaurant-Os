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
  Res,
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { type CartInput, cartSchema } from '@ros/shared/schemas/cart';
import {
  type CreateOrderInput,
  createOrderSchema,
  type ListOrdersQuery,
  listOrdersQuerySchema,
  type OrderDto,
  type OrderListDto,
  type PayOrderInput,
  payOrderSchema,
  type QuoteDto,
  quoteSchema,
  type RefundOrderInput,
  refundOrderSchema,
  type SplitOrderInput,
  type SplitOrderResponseDto,
  splitOrderResponseSchema,
  splitOrderSchema,
  type VoidOrderInput,
  voidOrderSchema,
} from '@ros/shared/schemas/orders';
import type { Response } from 'express';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { OrdersService } from './orders.service.js';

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
 * The order routes of M2-4 and M2-5, per the route map (plan §5.7): pricing
 * and creation and the lifecycle's non-void actions to `orders.create`, the
 * void to `orders.void`, reads to `orders.read`. The quote answers the priced
 * order without a row; `place` answers 201 and its replay — the same
 * idempotency key finding the first sale — answers 200 with that first sale.
 * The lifecycle actions answer 200 with the order after the action. The
 * static paths are declared before `:id` so Nest matches them first.
 */
@Controller()
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly orders: OrdersService) {}

  @Can(PermissionPolicy, 'orders.create')
  @Post('orders/quote')
  async quote(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<QuoteDto> {
    const cart: CartInput = parseBody(cartSchema, body);
    return quoteSchema.parse(await this.orders.quote(user, cart));
  }

  @Can(PermissionPolicy, 'orders.create')
  @Post('orders')
  async create(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<OrderDto> {
    const input: CreateOrderInput = parseBody(createOrderSchema, body);
    const { order, replayed } = await this.orders.place(user, input);
    // The first sale is a creation; its replay is the answer of the one that
    // already happened, and the status tells the client which one it got.
    response.status(replayed ? 200 : 201);
    return order;
  }

  @Can(PermissionPolicy, 'orders.read')
  @Get('orders')
  async listOrders(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<OrderListDto> {
    return this.orders.listOrders(user, parseListQuery(query));
  }

  @Can(PermissionPolicy, 'orders.read')
  @Get('orders/active')
  async listActiveOrders(
    @CurrentUser() user: AuthUser,
    @Query() query: unknown,
  ): Promise<OrderListDto> {
    return this.orders.listActiveOrders(user, parseListQuery(query));
  }

  @Can(PermissionPolicy, 'orders.read')
  @Get('orders/:id')
  async getOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<OrderDto> {
    const id = parseId(rawId);
    return this.orders.getOrder(user, id);
  }

  // ------------------------------------------------------------------
  // دورة الحياة (M2-5): أفعالٌ على طلبٍ قائم، والجواب الطلبُ بعد الفعل
  // ------------------------------------------------------------------

  /** يدفع السلة المؤجلة ويرسلها إلى المطبخ. */
  @Can(PermissionPolicy, 'orders.create')
  @HttpCode(200)
  @Post('orders/:id/pay')
  async pay(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<OrderDto> {
    const id = parseId(rawId);
    const input: PayOrderInput = parseBody(payOrderSchema, body);
    return this.orders.pay(user, id, input);
  }

  /** يلغي الطلب: سبباً وموافقة صاحب `orders.void`، ويعيد المدفوع. */
  @Can(PermissionPolicy, 'orders.void')
  @HttpCode(200)
  @Post('orders/:id/void')
  async voidOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<OrderDto> {
    const id = parseId(rawId);
    const input: VoidOrderInput = parseBody(voidOrderSchema, body);
    return this.orders.void(user, id, input);
  }

  /** ينقل أسطر سلة مؤجلة إلى سلة مؤجلة جديدة. */
  @Can(PermissionPolicy, 'orders.create')
  @HttpCode(200)
  @Post('orders/:id/split')
  async splitOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<SplitOrderResponseDto> {
    const id = parseId(rawId);
    const input: SplitOrderInput = parseBody(splitOrderSchema, body);
    return splitOrderResponseSchema.parse(
      await this.orders.split(user, id, input),
    );
  }

  /** يسلم الطلب إلى الزبون. */
  @Can(PermissionPolicy, 'orders.create')
  @HttpCode(200)
  @Post('orders/:id/complete')
  async completeOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<OrderDto> {
    const id = parseId(rawId);
    return this.orders.complete(user, id);
  }

  /** يسترجع كلياً أو بأسطر أو بمبلغ: سبباً وموافقة صاحب `orders.refund`. */
  @Can(PermissionPolicy, 'orders.refund')
  @HttpCode(200)
  @Post('orders/:id/refund')
  async refundOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<OrderDto> {
    const id = parseId(rawId);
    const input: RefundOrderInput = parseBody(refundOrderSchema, body);
    return this.orders.refund(user, id, input);
  }
}

/** The list query, validated the same way a body is: refuse what is unknown. */
function parseListQuery(query: unknown): ListOrdersQuery {
  if (
    query === undefined ||
    query === null ||
    Object.keys(query as object).length === 0
  ) {
    return { limit: 50 };
  }
  return parseBody(listOrdersQuerySchema, query);
}
