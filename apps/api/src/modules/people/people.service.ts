import { Inject, Injectable } from '@nestjs/common';
import {
  attendanceRecords,
  customers,
  deliveries,
  nodeSettings,
} from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { and, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';

@Injectable()
export class PeopleService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  private async scope(user: AuthUser) {
    if (user.branchId !== null)
      return { tenantId: user.tenantId, branchId: user.branchId };
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId == null || node.branchId == null)
      throw new AppError(ERROR_CODES.routeNotFound, 'Branch is not configured');
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  async createCustomer(
    user: AuthUser,
    input: { name: string; phone?: string; email?: string; address?: string },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(customers).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: input.name,
      phone: input.phone ?? null,
      email: input.email ?? null,
      address: input.address ?? null,
    });
    return {
      id,
      name: input.name,
      phone: input.phone ?? null,
      email: input.email ?? null,
      address: input.address ?? null,
    };
  }

  async listCustomers(user: AuthUser) {
    const scope = await this.scope(user);
    return this.db.db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, scope.tenantId),
          eq(customers.branchId, scope.branchId),
        ),
      );
  }

  async recordAttendance(
    user: AuthUser,
    input: {
      employeeId: string;
      kind: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
    },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(attendanceRecords).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      employeeId: input.employeeId,
      kind: input.kind,
    });
    return {
      id,
      employeeId: input.employeeId,
      kind: input.kind,
      occurredAt: new Date().toISOString(),
    };
  }

  async createDelivery(
    user: AuthUser,
    input: { orderId: string; customerId?: string; feeMinor: number },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(deliveries).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: input.orderId,
      customerId: input.customerId ?? null,
      feeMinor: input.feeMinor,
    });
    return {
      id,
      orderId: input.orderId,
      customerId: input.customerId ?? null,
      status: 'pending' as const,
      feeMinor: input.feeMinor,
    };
  }

  async updateDelivery(
    user: AuthUser,
    id: string,
    input: {
      status?:
        'pending' | 'assigned' | 'in_transit' | 'delivered' | 'cancelled';
      driverId?: string;
    },
  ) {
    const scope = await this.scope(user);
    const [delivery] = await this.db.db
      .select()
      .from(deliveries)
      .where(
        and(eq(deliveries.id, id), eq(deliveries.branchId, scope.branchId)),
      )
      .limit(1);
    if (delivery === undefined)
      throw new AppError(ERROR_CODES.routeNotFound, 'Delivery not found');
    await this.db.db
      .update(deliveries)
      .set({
        status: input.status ?? delivery.status,
        driverId: input.driverId ?? delivery.driverId,
      })
      .where(eq(deliveries.id, id));
    return {
      id,
      status: input.status ?? delivery.status,
      driverId: input.driverId ?? delivery.driverId,
    };
  }

  async listDeliveries(user: AuthUser) {
    const scope = await this.scope(user);
    return this.db.db
      .select()
      .from(deliveries)
      .where(
        and(
          eq(deliveries.tenantId, scope.tenantId),
          eq(deliveries.branchId, scope.branchId),
        ),
      );
  }
}
