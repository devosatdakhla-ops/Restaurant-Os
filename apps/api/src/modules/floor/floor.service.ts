import { Inject, Injectable } from '@nestjs/common';
import { floorTables, floorZones, nodeSettings, tableSessions } from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { and, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';

@Injectable()
export class FloorService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  private async resolveBranch(
    user: AuthUser,
  ): Promise<{ tenantId: string; branchId: string }> {
    if (user.branchId !== null) {
      return { tenantId: user.tenantId, branchId: user.branchId };
    }
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (
      node?.tenantId === null ||
      node?.tenantId === undefined ||
      node.branchId === null
    ) {
      throw new AppError(ERROR_CODES.routeNotFound, 'Floor is not configured');
    }
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  async list(user: AuthUser) {
    const scope = await this.resolveBranch(user);
    const zones = await this.db.db
      .select()
      .from(floorZones)
      .where(
        and(
          eq(floorZones.tenantId, scope.tenantId),
          eq(floorZones.branchId, scope.branchId),
        ),
      );
    const tables = await this.db.db
      .select()
      .from(floorTables)
      .where(
        and(
          eq(floorTables.tenantId, scope.tenantId),
          eq(floorTables.branchId, scope.branchId),
        ),
      );
    return {
      zones: zones.map((zone) => ({
        id: zone.id,
        name: zone.name,
        sort: zone.sort,
        isActive: zone.isActive === 1,
      })),
      tables: tables.map((table) => ({
        id: table.id,
        zoneId: table.zoneId,
        number: table.number,
        seats: table.seats,
        state: table.state,
      })),
    };
  }

  async createZone(user: AuthUser, input: { name: string; sort?: number }) {
    const scope = await this.resolveBranch(user);
    const id = uuidv7();
    await this.db.db.insert(floorZones).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: input.name,
      sort: input.sort ?? 0,
    });
    return { id, name: input.name, sort: input.sort ?? 0, isActive: true };
  }

  async createTable(
    user: AuthUser,
    input: { zoneId: string; number: string; seats?: number },
  ) {
    const scope = await this.resolveBranch(user);
    const [zone] = await this.db.db
      .select({ id: floorZones.id })
      .from(floorZones)
      .where(
        and(
          eq(floorZones.id, input.zoneId),
          eq(floorZones.tenantId, scope.tenantId),
          eq(floorZones.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (zone === undefined) {
      throw new AppError(ERROR_CODES.routeNotFound, 'Floor zone not found');
    }
    const id = uuidv7();
    await this.db.db.insert(floorTables).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      zoneId: input.zoneId,
      number: input.number,
      seats: input.seats ?? 4,
    });
    return {
      id,
      zoneId: input.zoneId,
      number: input.number,
      seats: input.seats ?? 4,
      state: 'available' as const,
    };
  }

  async openTable(
    user: AuthUser,
    input: { tableId: string; orderId?: string },
  ) {
    const scope = await this.resolveBranch(user);
    const [table] = await this.db.db
      .select()
      .from(floorTables)
      .where(
        and(
          eq(floorTables.id, input.tableId),
          eq(floorTables.tenantId, scope.tenantId),
          eq(floorTables.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (table === undefined) {
      throw new AppError(ERROR_CODES.routeNotFound, 'Floor table not found');
    }
    const [open] = await this.db.db
      .select()
      .from(tableSessions)
      .where(
        and(
          eq(tableSessions.tableId, input.tableId),
          eq(tableSessions.status, 'open'),
        ),
      )
      .limit(1);
    if (open !== undefined) {
      return {
        id: open.id,
        tableId: open.tableId,
        waiterId: open.waiterId,
        orderId: open.orderId,
        status: open.status,
        openedAt: open.openedAt.toISOString(),
        closedAt: open.closedAt?.toISOString() ?? null,
      };
    }
    const id = uuidv7();
    await this.db.db.insert(tableSessions).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      tableId: input.tableId,
      waiterId: user.id,
      orderId: input.orderId ?? null,
    });
    await this.db.db
      .update(floorTables)
      .set({ state: 'occupied' })
      .where(eq(floorTables.id, input.tableId));
    return {
      id,
      tableId: input.tableId,
      waiterId: user.id,
      orderId: input.orderId ?? null,
      status: 'open' as const,
      openedAt: new Date().toISOString(),
      closedAt: null,
    };
  }

  async closeTable(user: AuthUser, tableId: string) {
    const scope = await this.resolveBranch(user);
    const [open] = await this.db.db
      .select()
      .from(tableSessions)
      .where(
        and(
          eq(tableSessions.tableId, tableId),
          eq(tableSessions.status, 'open'),
          eq(tableSessions.tenantId, scope.tenantId),
          eq(tableSessions.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (open === undefined) {
      throw new AppError(
        ERROR_CODES.routeNotFound,
        'Open table session not found',
      );
    }
    const closedAt = new Date();
    await this.db.db
      .update(tableSessions)
      .set({ status: 'closed', closedAt })
      .where(eq(tableSessions.id, open.id));
    await this.db.db
      .update(floorTables)
      .set({ state: 'available' })
      .where(eq(floorTables.id, tableId));
    return {
      id: open.id,
      tableId: open.tableId,
      waiterId: open.waiterId,
      orderId: open.orderId,
      status: 'closed' as const,
      openedAt: open.openedAt.toISOString(),
      closedAt: closedAt.toISOString(),
    };
  }
}
