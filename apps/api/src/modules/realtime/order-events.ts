import { type OrderDto, type OrderLineDto } from '@ros/shared/schemas/orders';

import type { OrderScope } from '../orders/orders.repository.js';
import {
  type LineEventPayload,
  type OrderEventPayload,
  type RealtimeEvent,
  RealtimeService,
  roomsOf,
} from './realtime.service.js';

/**
 * بثّ أحداث الطلب وأسطره إلى غرفها (§5.8، M2-7): الحمولة ما تعرف به
 * الشاشة من هم وتتصرف، والتفصيل قراءةٌ من الـAPI. خدماتُ الطلبات
 * والمطبخ تستدعيها بعد تثبيت معاملاتها لا داخله.
 */

export interface OrderEventDestinations {
  pos: boolean;
  kds: boolean;
  board: boolean;
}

/** محطات الأسطر: عدّةُ السطر نفسه وخياراتُه وبدائله، بلا تكرار ولا فراغ. */
export function stationsOfLines(lines: OrderLineDto[]): string[] {
  const stations = new Set<string>();
  for (const line of lines) {
    if (line.stationId !== null) {
      stations.add(line.stationId);
    }
    for (const option of line.options) {
      if (option.stationId !== null) {
        stations.add(option.stationId);
      }
    }
    for (const choice of line.comboChoices) {
      if (choice.stationId !== null) {
        stations.add(choice.stationId);
      }
    }
  }
  return [...stations];
}

export function stationsOfOrder(order: OrderDto): string[] {
  return stationsOfLines(order.lines);
}

export function orderEventPayload(order: OrderDto): OrderEventPayload {
  return {
    orderId: order.id,
    status: order.status,
    orderType: order.orderType,
    invoiceNumber: order.invoiceNumber,
    invoiceValue: order.invoiceValue,
    sentAt: order.sentAt,
    stations: stationsOfOrder(order),
  };
}

/** يبثّ حدثَ الطلب: غرفة الـPOS، وغرف المطبخ (الكل + كل محطة يلمسه)، والنداء. */
export function emitOrderEvent(
  realtime: RealtimeService,
  event: RealtimeEvent,
  order: OrderDto,
  scope: OrderScope,
  destinations: OrderEventDestinations,
): void {
  const payload = orderEventPayload(order);
  if (destinations.pos) {
    realtime.emitToRoom(roomsOf.pos(scope.branchId), event, payload);
  }
  if (destinations.kds) {
    realtime.emitToRoom(roomsOf.kdsAll(scope.branchId), event, payload);
    for (const station of payload.stations) {
      realtime.emitToRoom(
        roomsOf.kdsStation(scope.branchId, station),
        event,
        payload,
      );
    }
  }
  if (destinations.board) {
    realtime.emitToRoom(roomsOf.board(scope.branchId), event, payload);
  }
}

/** يبثّ حدثَ السطر إلى غرف المطبخ التي تعده أسطرُه، وإلى غرفة الكاشير. */
export function emitLineEvent(
  realtime: RealtimeService,
  orderId: string,
  orderLineIds: string[],
  lines: OrderLineDto[],
  scope: OrderScope,
): void {
  const payload: LineEventPayload = { orderId, orderLineIds };
  realtime.emitToRoom(roomsOf.pos(scope.branchId), 'line.updated', payload);
  realtime.emitToRoom(roomsOf.kdsAll(scope.branchId), 'line.updated', payload);
  for (const station of stationsOfLines(lines)) {
    realtime.emitToRoom(
      roomsOf.kdsStation(scope.branchId, station),
      'line.updated',
      payload,
    );
  }
}
