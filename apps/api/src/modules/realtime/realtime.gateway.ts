import { WsAuthenticator } from '@nestjs/authentication';
import { Inject } from '@nestjs/common';
import { type OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import { nodeSettings } from '@ros/db';
import type { Socket } from 'socket.io';
import type { Server } from 'socket.io';

import { AppConfig } from '../../config/app-config.js';
import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';
import { RealtimeService, roomsOf } from './realtime.service.js';

/**
 * The one socket.io gateway of the branch. The handshake must carry a valid
 * session cookie: the authentication package's ws authenticator runs the same
 * session provider the HTTP guard runs, and a stranger is refused — the
 * authenticator closes their transport, and the middleware answers with an
 * error instead of announcing the connection. A foreign Origin joins them,
 * refused the same way: browsers send cookies on cross-site upgrades, and the
 * same check the HTTP side makes holds here (SameSite=Strict is the second
 * line).
 *
 * The checks and the room joins run in socket.io middleware, not in
 * `handleConnection`: Nest fires that hook and moves on, so a client could
 * appear connected before its rooms were joined and miss the first events.
 * From middleware, a client is only announced once its rooms are in place.
 *
 * The rooms are those of the node's branch that the user's permissions name
 * (plan §5.8): the POS room behind `orders.read`, and the kitchen rooms
 * behind `kds.read`. The station rooms join in M2, when stations exist to
 * name them.
 */
@WebSocketGateway({
  // The handshake reflects the caller's origin: the cookie is SameSite=Strict,
  // so a cross-site connection carries no session to abuse, and the dev web
  // server on another port connects with the same env the HTTP side trusts.
  cors: { origin: true, credentials: true },
})
export class RealtimeGateway implements OnGatewayInit {
  constructor(
    @Inject(WsAuthenticator) private readonly wsAuth: WsAuthenticator,
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(AppConfig) private readonly config: AppConfig,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Server): void {
    this.realtime.attach(server);
    server.use((socket: Socket, next: (error?: Error) => void) => {
      this.authorize(socket)
        .then(() => next())
        .catch((error: unknown) =>
          next(error instanceof Error ? error : new Error('refused')),
        );
    });
  }

  /** Authenticates the handshake and joins the rooms the user's permissions open. */
  private async authorize(socket: Socket): Promise<void> {
    const result = await this.wsAuth.authenticateConnection(socket);
    const user: AuthUser | null =
      (result?.user as AuthUser | undefined) ?? null;
    if (user === null) {
      // The authenticator has already closed the transport (1008).
      throw new Error('no session');
    }

    const origin = socket.handshake.headers.origin;
    if (typeof origin === 'string' && !this.originAllowed(origin, socket)) {
      socket.disconnect(true);
      throw new Error('origin refused');
    }

    const branchId = await this.branchOfNode();
    if (branchId === null) {
      return; // No first-run setup yet: no branch rooms to join.
    }
    // شاشة المحطة تُعلن محطتها في المصافحة (`auth: { stationId }`)، فتنضم
    // إلى غرفتها وحدها: لا يصلها إلا ما يلمس عدّتها (M2-7). ومن لم يعلن
    // محطةً — عرض «كل المحطات» وشاشة النداء — ينضم إلى الغرفتين العامتين.
    const stationId = stationOfHandshake(socket);
    for (const room of roomsFor(user, branchId, stationId)) {
      socket.join(room);
    }
  }

  /** The caller's own origin, or one the environment named as trusted. */
  private originAllowed(origin: string, socket: Socket): boolean {
    const host = socket.handshake.headers.host;
    if (typeof host === 'string') {
      try {
        if (new URL(origin).host === host) {
          return true;
        }
      } catch {
        return false;
      }
    }
    return this.config.trustedOrigins.includes(origin);
  }

  private async branchOfNode(): Promise<string | null> {
    const [node] = await this.db.db
      .select({ branchId: nodeSettings.branchId })
      .from(nodeSettings)
      .limit(1);
    return node?.branchId ?? null;
  }
}

/** The rooms the user's permissions open (plan §5.8). A kitchen screen that
 * names its station joins that station's room alone; one that names none is
 * the all-stations view and the board, and joins both public kitchen rooms. */
export function roomsFor(
  user: AuthUser,
  branchId: string,
  stationId?: string,
): string[] {
  const rooms: string[] = [];
  if (user.permissionKeys.includes('orders.read')) {
    rooms.push(roomsOf.pos(branchId));
  }
  if (user.permissionKeys.includes('kds.read')) {
    if (stationId !== undefined) {
      rooms.push(roomsOf.kdsStation(branchId, stationId));
    } else {
      rooms.push(roomsOf.kdsAll(branchId), roomsOf.board(branchId));
    }
  }
  return rooms;
}

/** The station a handshake named, if it is a shape a station id can have. */
function stationOfHandshake(socket: Socket): string | undefined {
  const auth: unknown = socket.handshake.auth;
  const stationId = (auth as { stationId?: unknown } | undefined)?.stationId;
  if (typeof stationId !== 'string') {
    return undefined;
  }
  // شكلٌ فقط: غرفةُ معرّف لا يوجد لا تسمع شيئاً، فلا ضرر في الانضمام إليها.
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    stationId,
  )
    ? stationId
    : undefined;
}
