import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

/**
 * The events the branch pushes to its screens, and the rooms they go to
 * (plan §5.8). Events are notifications only (decision A5): the state lives
 * in the database, and a screen that missed one re-reads it from the API, so
 * a lost event never loses data.
 */
export const REALTIME_EVENTS = [
  'order.created',
  'order.updated',
  'order.ready',
  'order.voided',
  'line.updated',
  'availability.changed',
  'print.status',
  'shift.updated',
  'config.changed',
] as const;

export type RealtimeEvent = (typeof REALTIME_EVENTS)[number];

/**
 * ما يحمله حدثُ الطلب: ما تحتاجه الشاشة لتعرف من هم وكيف تتصرف فوراً —
 * والتفصيل قراءةٌ من الـAPI (القرار A5).
 */
export interface OrderEventPayload {
  orderId: string;
  status: string;
  orderType: string;
  invoiceNumber: string | null;
  /** الرقم القصير للشاشات، كما §5.10 سمّاه. */
  invoiceValue: number | null;
  sentAt: string | null;
  /** محطات المطبخ التي يلمسها الطلب: أسطره وخياراته وبدائله. */
  stations: string[];
}

/** ما يحمله حدثُ السطر: من هم فتعرف الشاشة ما تعيد قراءته. */
export interface LineEventPayload {
  orderId: string;
  orderLineIds: string[];
}

/** The rooms of one branch. The branch is the node's own (plan §5.2). */
export const roomsOf = {
  pos: (branchId: string): string => `branch:${branchId}:pos`,
  kdsAll: (branchId: string): string => `branch:${branchId}:kds:all`,
  kdsStation: (branchId: string, stationId: string): string =>
    `branch:${branchId}:kds:${stationId}`,
  board: (branchId: string): string => `branch:${branchId}:board`,
} as const;

/**
 * The one send output the rest of the app uses: `emitToRoom()`, fire and
 * forget. Silent when no gateway is attached — an event is a notification,
 * and its absence costs a re-read, never data.
 */
@Injectable()
export class RealtimeService {
  private attached: Server | null = null;

  /** The gateway hands the socket.io server over once it is created. */
  attach(server: Server): void {
    this.attached = server;
  }

  emitToRoom(room: string, event: RealtimeEvent, payload: unknown): void {
    this.attached?.to(room).emit(event, payload);
  }
}
