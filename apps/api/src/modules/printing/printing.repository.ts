import { Inject, Injectable } from '@nestjs/common';
import {
  type BilingualName,
  branches,
  branchSettings,
  type Db,
  printers,
  printJobs,
  tenderTypes,
} from '@ros/db';
import { and, asc, desc, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import {
  type OrderRow,
  type OrderScope,
  OrdersRepository,
} from '../orders/orders.repository.js';

/**
 * كل قراءة طابورِ الطباعة وكتابته، محصورة بنطاق المستدعي. المهمة دائمة:
 * تُدخل ولا تُحذف، وحالتها هي قصتها.
 */

export interface PrintJobRow {
  id: string;
  printerId: string;
  orderId: string | null;
  kind: 'receipt' | 'kitchen' | 'drawer' | 'test' | 'report';
  status: 'queued' | 'printing' | 'done' | 'failed';
  attempts: number;
  payload: unknown;
  lastError: string | null;
  createdAt: Date;
  printedAt: Date | null;
}

export interface PrinterRow {
  id: string;
  name: string;
  channel: 'tcp' | 'usb' | 'dummy';
  address: string | null;
  purpose: 'receipt' | 'kitchen';
  isDefault: boolean;
  copies: number;
}

const jobColumns = {
  id: printJobs.id,
  printerId: printJobs.printerId,
  orderId: printJobs.orderId,
  kind: printJobs.kind,
  status: printJobs.status,
  attempts: printJobs.attempts,
  payload: printJobs.payload,
  lastError: printJobs.lastError,
  createdAt: printJobs.createdAt,
  printedAt: printJobs.printedAt,
} as const;

const printerColumns = {
  id: printers.id,
  name: printers.name,
  channel: printers.channel,
  address: printers.address,
  purpose: printers.purpose,
  isDefault: printers.isDefault,
  copies: printers.copies,
} as const;

/** حقول الترويسة كما تُقرأ من الإعدادات النشطة. */
export interface ReceiptContext {
  branchName: string;
  settings: {
    legalName: string | null;
    ice: string | null;
    ifNumber: string | null;
    rcNumber: string | null;
    cnssNumber: string | null;
    address: string | null;
    phone: string | null;
    invoiceHeader: string | null;
    invoiceFooter: string | null;
  };
}

@Injectable()
export class PrintingRepository {
  constructor(
    // بلا حالةٍ ولا اعتماديات: نسخةُ كل وحدةٍ منها تعمل بلا أذى.
    @Inject(OrdersRepository) private readonly orders: OrdersRepository,
  ) {}

  /** يُدخل مهمةً داخل معاملة المستدعي، ويعيد قراءتها — لا `.returning()`. */
  async insertJob(
    executor: Db,
    scope: OrderScope,
    values: {
      /** null يترك الطابعة للعامل: الافتراضيةُ للغرض وقتَ الطباعة. */
      printerId: string | null;
      orderId?: string | null;
      kind: 'receipt' | 'kitchen' | 'drawer' | 'test' | 'report';
      payload?: unknown;
    },
  ): Promise<PrintJobRow> {
    const id = uuidv7();
    await executor.insert(printJobs).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      printerId: values.printerId,
      orderId: values.orderId ?? null,
      kind: values.kind,
      payload: (values.payload ??
        {}) as (typeof printJobs.$inferInsert)['payload'],
    });
    const row = await this.findJob(executor, scope, id);
    if (row === undefined) {
      throw new Error('The insert of the print job answered no row');
    }
    return row;
  }

  async findJob(
    executor: Db,
    scope: OrderScope,
    jobId: string,
  ): Promise<PrintJobRow | undefined> {
    const [row] = await executor
      .select(jobColumns)
      .from(printJobs)
      .where(
        and(
          eq(printJobs.tenantId, scope.tenantId),
          eq(printJobs.branchId, scope.branchId),
          eq(printJobs.id, jobId),
        ),
      )
      .limit(1);
    return row === undefined ? undefined : (row as unknown as PrintJobRow);
  }

  /** أول مهمةٍ مستحقة بالترتيب: أقدمُ منشأة، واستحقاقُها حان. */
  async nextDueJob(
    executor: Db,
    scope: OrderScope,
    now: Date,
  ): Promise<PrintJobRow | undefined> {
    const [row] = await executor
      .select(jobColumns)
      .from(printJobs)
      .where(
        and(
          eq(printJobs.tenantId, scope.tenantId),
          eq(printJobs.branchId, scope.branchId),
          eq(printJobs.status, 'queued'),
          or(
            isNull(printJobs.nextAttemptAt),
            lte(printJobs.nextAttemptAt, now),
          ),
        ),
      )
      .orderBy(asc(printJobs.createdAt))
      .limit(1);
    return row === undefined ? undefined : (row as unknown as PrintJobRow);
  }

  async updateJob(
    executor: Db,
    scope: OrderScope,
    jobId: string,
    changes: {
      status?: 'queued' | 'printing' | 'done' | 'failed';
      attempts?: number;
      nextAttemptAt?: Date | null;
      lastError?: string | null;
      printedAt?: Date | null;
    },
  ): Promise<void> {
    await executor
      .update(printJobs)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(printJobs.tenantId, scope.tenantId),
          eq(printJobs.branchId, scope.branchId),
          eq(printJobs.id, jobId),
        ),
      );
  }

  /** قائمة المهام، الأحدث أولاً، بعددٍ محدود. */
  async listJobs(
    executor: Db,
    scope: OrderScope,
    limit: number,
  ): Promise<PrintJobRow[]> {
    const rows = await executor
      .select(jobColumns)
      .from(printJobs)
      .where(
        and(
          eq(printJobs.tenantId, scope.tenantId),
          eq(printJobs.branchId, scope.branchId),
        ),
      )
      .orderBy(desc(printJobs.createdAt))
      .limit(limit);
    return rows as unknown as PrintJobRow[];
  }

  /** الطابعة الافتراضية للغرض: فواتيرٌ على الافتراضي، ومطبخٌ على افتراضي المطبخ. */
  async defaultPrinter(
    executor: Db,
    scope: OrderScope,
    purpose: 'receipt' | 'kitchen',
  ): Promise<PrinterRow | undefined> {
    const [row] = await executor
      .select(printerColumns)
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          eq(printers.purpose, purpose),
          eq(printers.isDefault, true),
          isNull(printers.archivedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async findPrinter(
    executor: Db,
    scope: OrderScope,
    printerId: string,
  ): Promise<PrinterRow | undefined> {
    const [row] = await executor
      .select(printerColumns)
      .from(printers)
      .where(
        and(
          eq(printers.tenantId, scope.tenantId),
          eq(printers.branchId, scope.branchId),
          eq(printers.id, printerId),
        ),
      )
      .limit(1);
    return row;
  }

  /** سياق الفرع الذي تُقرأ منه ترويسة الفاتورة: اسمُ الفرع وإعداداته النشطة. */
  async receiptContext(
    executor: Db,
    scope: OrderScope,
  ): Promise<ReceiptContext | undefined> {
    const [row] = await executor
      .select({
        branchName: branches.name,
        legalName: branchSettings.legalName,
        ice: branchSettings.ice,
        ifNumber: branchSettings.ifNumber,
        rcNumber: branchSettings.rcNumber,
        cnssNumber: branchSettings.cnssNumber,
        address: branchSettings.address,
        phone: branchSettings.phone,
        headerText: branchSettings.invoiceHeader,
        footerText: branchSettings.invoiceFooter,
      })
      .from(branchSettings)
      .innerJoin(branches, eq(branches.id, branchSettings.branchId))
      .where(
        and(
          eq(branchSettings.tenantId, scope.tenantId),
          eq(branchSettings.branchId, scope.branchId),
          isNull(branchSettings.archivedAt),
        ),
      )
      .limit(1);
    if (row === undefined) {
      return undefined;
    }
    const settings = {
      legalName: row.legalName,
      ice: row.ice,
      ifNumber: row.ifNumber,
      rcNumber: row.rcNumber,
      cnssNumber: row.cnssNumber,
      address: row.address,
      phone: row.phone,
      invoiceHeader: row.headerText,
      invoiceFooter: row.footerText,
    };
    return { branchName: row.branchName, settings };
  }

  /** أسماء طرق الدفع بالمعرّفات، لسطر «المدفوع (نقداً)». */
  async tenderNames(
    executor: Db,
    scope: OrderScope,
    tenderIds: readonly string[],
  ): Promise<Map<string, BilingualName>> {
    const names = new Map<string, BilingualName>();
    if (tenderIds.length === 0) {
      return names;
    }
    const rows = await executor
      .select({ id: tenderTypes.id, name: tenderTypes.name })
      .from(tenderTypes)
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          inArray(tenderTypes.id, [...tenderIds]),
        ),
      );
    for (const row of rows) {
      names.set(row.id, row.name);
    }
    return names;
  }

  /** قراءة الطلب وأسطره ومدفوعاته من المستودع المُعار. */
  orderOf(
    executor: Db,
    scope: OrderScope,
    orderId: string,
  ): Promise<OrderRow | undefined> {
    return this.orders.findOrderRow(executor, scope, orderId);
  }

  relationsOf(executor: Db, orderId: string) {
    return this.orders.getOrderRelations(executor, orderId);
  }
}
