import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Db, nodeSettings } from '@ros/db';
import {
  concatCommands,
  cut,
  drawerOpen,
  init,
  raster,
} from '@ros/escpos/encoder';
import { type ReceiptData, type ReceiptLine } from '@ros/escpos/layout';
import { RECEIPT_WIDTH_80MM, renderReceiptBitmap } from '@ros/escpos/raster';
import { receiptEscposBytes } from '@ros/escpos/templates/receipt';
import { shiftReportEscposBytes } from '@ros/escpos/templates/shift-report';
import { type PrintTransport } from '@ros/escpos/transport';
import { createFakeTransport } from '@ros/escpos/transports/fake';
import { createTcpTransport } from '@ros/escpos/transports/tcp';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { type PrintJobDto } from '@ros/shared/schemas/printing';

import { AppConfig } from '../../config/app-config.js';
import { DbContext } from '../../db/db-context.js';
import { ApprovalService } from '../audit/approval.service.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import {
  type OrderRow,
  type OrderScope,
  type PaymentRow,
} from '../orders/orders.repository.js';
import { RealtimeService, roomsOf } from '../realtime/realtime.service.js';
import { PrintingRepository, type PrintJobRow } from './printing.repository.js';

/**
 * وحدة الطباعة (M2-12): كلُّ فاتورةٍ مهمةٌ دائمة في `print_jobs` قبل أن
 * تصل بايتاً إلى أي قناة، وعاملٌ واحد يعالج بالترتيب — أقدمُ منشأة أولاً —
 * ويعيد المحاولة بتراجعٍ أُسّي حتى سقفِ المحاولات، والفاتورة النقدية تجر
 * معها نبضةَ الدرج، وإعادةُ الطباعة موافقتُها PINُ صاحب `orders.reprint`
 * وسطرُ حركتها في المعاملة نفسها.
 *
 * القواعد التي يحفظها:
 *
 * - **الرسم من سجل الطلب وقت الطباعة** (§5.11): الحمولة معرّفاتٌ فقط،
 *   والبايتات تُبنى من الصفوف لحظةَ الإرسال — فإعادةُ الطباعة مطابقةٌ
 *   للأصل ما دام السجل سجلاً.
 * - **القناة من الطابعة لا من المهمة**: `tcp` على العنوان المحفوظ، و
 *   `dummy` تجرع للذاكرة، و`usb` ترفض بوضوحٍ حتى يجيء العتاد. والنسخ
 *   (`copies`) إرسالٌ بآمِدها على القناة ذاتها.
 * - **الفشل خُطوةٌ ليست نهاية**: كلُّ رفضٍ يزيد المحاولات ويُؤجل الاستحقاق
 *   بتراجعٍ أُسّي حتى خمس محاولات، ثم `failed` — والحالة تصل الكاشير
 *   لحظياً بـ`print.status` فيعلم أن ورقته لم تُطبع.
 */

/** سقفُ المحاولات قبل أن تسكن المهمة `failed` للأبد. */
const MAX_ATTEMPTS = 5;

@Injectable()
export class PrintingService implements OnApplicationBootstrap {
  private loop: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(PrintingRepository) private readonly repo: PrintingRepository,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(AppConfig) private readonly config: AppConfig,
  ) {}

  /** حلقةُ العامل: تستيقظ كل فترةٍ وتعالج مهمةً واحدة، وتنام إذا أُمرت. */
  onApplicationBootstrap(): void {
    const pollMs = this.config.printingPollMs;
    if (pollMs > 0) {
      this.start(pollMs);
    }
  }

  start(pollMs: number): void {
    if (this.loop !== null) {
      return;
    }
    this.loop = setInterval(() => {
      void this.tick();
    }, pollMs);
  }

  stop(): void {
    if (this.loop !== null) {
      clearInterval(this.loop);
      this.loop = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      await this.runOnce();
    } catch {
      // العامل لا يموت من عطلٍ عابر: الدورة التالية تعيد المحاولة.
    } finally {
      this.running = false;
    }
  }

  // ------------------------------------------------------------------
  // الإنشاء
  // ------------------------------------------------------------------

  /**
   * يُدخل مهمةَ فاتورةٍ لطلبٍ أُرسل، ومعها نبضةُ الدرج إن كان دفعُه نقدياً
   * يفتح الدرَج — تُستدعى بعد تثبيتِ الطلب لا داخله، فالفاتورة تتبع البيع
   * لا تسبقه.
   */
  async enqueueForOrder(scope: OrderScope, orderId: string): Promise<void> {
    const order = await this.mustFindOrder(scope, orderId);
    // الطابعة تُحلّ وقتَ الطباعة لا وقتَ البيع: بيعٌ سبق طابعتَه ما يزال
    // يطبع، وإصلاحُ الإعدادات ينقذ المهمة المعلقة — والفشل شأنُ العامل.
    const receipt = await this.repo.insertJob(this.db.db, scope, {
      printerId: null,
      orderId,
      kind: 'receipt',
      payload: { orderNumber: order.invoiceNumber ?? undefined },
    });
    this.emitJobStatus(scope, receipt, 'queued');
    if (order.paymentStatus !== 'unpaid') {
      const { payments } = await this.repo.relationsOf(this.db.db, orderId);
      const opensDrawer = payments.some((payment) => payment.opensDrawer);
      if (opensDrawer) {
        const drawer = await this.repo.insertJob(this.db.db, scope, {
          printerId: null,
          orderId,
          kind: 'drawer',
          payload: { orderNumber: order.invoiceNumber ?? undefined },
        });
        this.emitJobStatus(scope, drawer, 'queued');
      }
    }
  }

  /** صفحةُ اختبارٍ على طابعةٍ بعينها: من إعدادات الفرع، بمفتاح الفرع. */
  async enqueueTest(user: AuthUser, printerId: string): Promise<PrintJobDto> {
    const scope = await this.resolveScope(user);
    const printer = await this.repo.findPrinter(this.db.db, scope, printerId);
    if (printer === undefined) {
      throw new AppError(
        ERROR_CODES.settingsNotFound,
        'The printer does not exist here',
      );
    }
    const job = await this.repo.insertJob(this.db.db, scope, {
      printerId,
      kind: 'test',
      payload: {
        title: { ar: 'صفحة اختبار', fr: 'Page de test' },
        extra: { printerName: printer.name },
      },
    });
    this.emitJobStatus(scope, job, 'queued');
    return this.toJobDto(job);
  }

  /**
   * نبضةُ درجٍ بلا فاتورة (M3-3): حركةُ نقدٍ أو فتحُ درجٍ يضيف مهمةَ
   * `drawer` إلى الطابور — تُستدعى بعد تثبيت الحركة لا داخلها، فالطابعة
   * تتبع ما وقع لا تسبقه.
   */
  async enqueueDrawerPulse(scope: OrderScope): Promise<void> {
    const job = await this.repo.insertJob(this.db.db, scope, {
      printerId: null,
      kind: 'drawer',
      payload: {},
    });
    this.emitJobStatus(scope, job, 'queued');
  }

  /**
   * تقريرُ ورديةٍ على الورق (M3-5): التقريرُ نفسُه يسافر في الحمولة —
   * أرقامُه أرقامُ لحظةِ الطلب لا لحظةِ الطباعة — والرسمُ من الحمولة
   * وترويسة الفرع وقت الطباعة، فإعادةُ قراءةِ المهمةِ لا تغيّر ورقتها.
   */
  async enqueueShiftReport(
    scope: OrderScope,
    shiftId: string,
    reportKind: 'x' | 'z',
    report: Record<string, unknown>,
  ): Promise<PrintJobDto> {
    const job = await this.repo.insertJob(this.db.db, scope, {
      printerId: null,
      kind: 'report',
      payload: {
        extra: { shiftId, reportKind, report },
      },
    });
    this.emitJobStatus(scope, job, 'queued');
    return this.toJobDto(job);
  }

  /** يعيد طباعة فاتورةٍ بموافقتهن PINُ صاحب `orders.reprint`، وسطرُ حركته في المعاملة. */
  async reprint(
    user: AuthUser,
    orderId: string,
    approval: { pin: unknown },
  ): Promise<PrintJobDto> {
    const scope = await this.resolveScope(user);

    const jobId = await this.db.db.transaction(async (tx) => {
      const order = await this.mustFindOrder(scope, orderId, tx);
      if (order.invoiceNumber === null) {
        throw new AppError(
          ERROR_CODES.orderInvalidTransition,
          'A parked cart has no invoice to reprint',
          { details: { orderId, status: order.status } },
        );
      }
      const approval_ = await this.approvals.approve(
        {
          pin: approval.pin,
          permission: 'orders.reprint',
          tenantId: user.tenantId,
        },
        tx,
      );
      const job = await this.repo.insertJob(tx, scope, {
        printerId: null,
        orderId,
        kind: 'receipt',
        payload: { orderNumber: order.invoiceNumber, extra: { reprint: true } },
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval_.approverUserId,
          action: 'orders.reprinted',
          entityType: 'order',
          entityId: orderId,
          diff: { invoiceNumber: order.invoiceNumber },
        },
        tx,
      );
      return job.id;
    });

    const job = await this.mustFindJob(scope, jobId);
    this.emitJobStatus(scope, job, 'queued');
    return this.toJobDto(job);
  }

  /** قائمة المهام للحارس: الأحدث أولاً، محصورة بخمسين — فلا سقفَ يُهدَر. */
  async listJobs(user: AuthUser, limit: number): Promise<PrintJobDto[]> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listJobs(this.db.db, scope, limit);
    return rows.map((row) => this.toJobDto(row));
  }

  // ------------------------------------------------------------------
  // العامل
  // ------------------------------------------------------------------

  /**
   * يعالج مهمةً واحدة مستحقة إن وُجدت: تختبر بالترتيب، فتُبنى بايتاتُها من
   * سجل الطلب، وتُرسل على قناة طابعتها، وتمضي أو تُؤجَّل بتراجعها.
   */
  async runOnce(): Promise<PrintJobDto | undefined> {
    const scope = await this.nodeScope();
    const now = new Date();
    const job = await this.repo.nextDueJob(this.db.db, scope, now);
    if (job === undefined) {
      return undefined;
    }
    await this.repo.updateJob(this.db.db, scope, job.id, {
      status: 'printing',
    });

    try {
      const printer =
        job.printerId !== null
          ? await this.repo.findPrinter(this.db.db, scope, job.printerId)
          : await this.repo.defaultPrinter(this.db.db, scope, 'receipt');
      if (printer === undefined) {
        // لا طابعة فواتير بعد: مهمةٌ معلقة تُعاد بتراجعها حتى تُضبط
        // الإعدادات — والإصلاحُ ينقذها، فلا فاتورةً تضيع.
        throw new Error('The branch has no default receipt printer yet');
      }
      const bytes = await this.jobBytes(scope, job);
      const transport = this.transportOf(printer.channel, printer.address);
      for (let copy = 0; copy < printer.copies; copy += 1) {
        await transport.send(bytes);
      }

      await this.repo.updateJob(this.db.db, scope, job.id, {
        status: 'done',
        printedAt: new Date(),
        lastError: null,
      });
      const done = await this.mustFindJob(scope, job.id);
      this.emitJobStatus(scope, done, 'done');
      return this.toJobDto(done);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const attempts = job.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await this.repo.updateJob(this.db.db, scope, job.id, {
          status: 'failed',
          attempts,
          lastError: message,
        });
        const failed = await this.mustFindJob(scope, job.id);
        this.emitJobStatus(scope, failed, 'failed');
        return this.toJobDto(failed);
      }
      // التراجع أُسّي: خمس ثوانٍ ثم عشرة حتى خمس دقائق — العطل العابر
      // يُعالج والطابعة المزروعة لا تُغرق الطابور.
      const backoffMs = Math.min(5_000 * 2 ** (attempts - 1), 300_000);
      await this.repo.updateJob(this.db.db, scope, job.id, {
        status: 'queued',
        attempts,
        nextAttemptAt: new Date(Date.now() + backoffMs),
        lastError: message,
      });
      const delayed = await this.mustFindJob(scope, job.id);
      this.emitJobStatus(scope, delayed, 'queued');
      return this.toJobDto(delayed);
    }
  }

  /** بايتاتُ المهمة من سجل الطلب: فاتورةٌ تُرسم، ودرجٌ نبضة، واختبارٌ صفحة، وتقريرُ ورديةٍ من حمولته. */
  private async jobBytes(
    scope: OrderScope,
    job: PrintJobRow,
  ): Promise<Uint8Array> {
    if (job.kind === 'drawer') {
      return drawerOpen();
    }
    if (job.kind === 'report') {
      const payload = (job.payload ?? {}) as {
        extra?: { reportKind?: 'x' | 'z'; report?: Record<string, unknown> };
      };
      const reportKind = payload.extra?.reportKind ?? 'x';
      const report = payload.extra?.report ?? {};
      const context = await this.repo.receiptContext(this.db.db, scope);
      if (context === undefined) {
        throw new Error(
          'The branch has no active settings row to draw the report header from',
        );
      }
      return shiftReportEscposBytes(
        {
          lang: 'ar',
          kind: reportKind,
          branchName: context.branchName,
          ...report,
        } as Parameters<typeof shiftReportEscposBytes>[0],
        {
          widthDots: RECEIPT_WIDTH_80MM,
        },
      );
    }
    if (job.kind === 'test') {
      const payload = (job.payload ?? {}) as {
        title?: { ar?: string; fr?: string };
        extra?: { printerName?: string };
      };
      const printerName = payload.extra?.printerName ?? '';
      const title = payload.title?.ar ?? 'صفحة اختبار';
      return receiptEscposBytes(
        {
          lang: 'ar',
          branch: {
            name:
              printerName === '' ? 'اختبار الطباعة' : `اختبار: ${printerName}`,
            headerText: title,
            footerText: `${new Date().toISOString()}`,
          },
          invoiceNumber: 'TEST',
          createdAt: new Date().toISOString(),
          lines: [],
          taxByRate: [],
          payments: [],
          netMinor: 0,
          taxMinor: 0,
          totalMinor: 0,
        },
        { widthDots: RECEIPT_WIDTH_80MM },
      );
    }
    if (job.kind === 'receipt') {
      const data = await this.buildReceiptData(scope, job.orderId ?? '');
      return concatCommands(
        init(),
        raster(renderReceiptBitmap(data, { widthDots: RECEIPT_WIDTH_80MM })),
        cut(),
      );
    }
    throw new Error(`The ${job.kind} job has no renderer yet`);
  }

  /**
   * يبني بيانات القالب من صفوف الطلب والإعدادات (§5.11): الترويسة من
   * الإعدادات، والأسطر من لقطاتها، والمدفوعات بأسماء طرقها، والباقي من
   * مجموع ما رُدّ — كلُّ مبلغٍ سنتيمٌ صحيح يمرّ على `formatMoney`.
   */
  private async buildReceiptData(
    scope: OrderScope,
    orderId: string,
  ): Promise<ReceiptData> {
    const order = await this.mustFindOrder(scope, orderId);
    const context = await this.repo.receiptContext(this.db.db, scope);
    if (context === undefined) {
      throw new Error(
        'The branch has no active settings row to draw the header from',
      );
    }
    const { lines, payments } = await this.repo.relationsOf(
      this.db.db,
      orderId,
    );
    const tenderNames = await this.repo.tenderNames(
      this.db.db,
      scope,
      payments.map((payment) => payment.tenderTypeId),
    );

    const receiptLines: ReceiptLine[] = lines.map((line) => ({
      name: line.name.ar,
      options: (line.options as Array<{ name: { ar: string } }>).map(
        (option) => option.name.ar,
      ),
      quantity: line.quantity,
      unitMinor: line.unitPriceMinor,
      totalMinor: line.netMinor + line.taxMinor,
    }));
    const changeMinor = payments.reduce(
      (sum, payment) => sum + (payment.changeMinor ?? 0),
      0,
    );

    return {
      lang: 'ar',
      branch: {
        name: context.branchName,
        legalName: context.settings.legalName ?? undefined,
        ice: context.settings.ice ?? undefined,
        ifNumber: context.settings.ifNumber ?? undefined,
        rcNumber: context.settings.rcNumber ?? undefined,
        cnssNumber: context.settings.cnssNumber ?? undefined,
        address: context.settings.address ?? undefined,
        phone: context.settings.phone ?? undefined,
        headerText: context.settings.invoiceHeader ?? undefined,
        footerText: context.settings.invoiceFooter ?? undefined,
      },
      invoiceNumber: order.invoiceNumber ?? '',
      createdAt: (order.sentAt ?? order.createdAt).toISOString(),
      lines: receiptLines,
      discountMinor: order.discountMinor > 0 ? order.discountMinor : undefined,
      taxByRate: taxByRateOf(order),
      payments: payments.map((payment: PaymentRow) => ({
        label: tenderNames.get(payment.tenderTypeId)?.ar ?? payment.kind,
        amountMinor: payment.amountMinor,
      })),
      changeMinor: changeMinor > 0 ? changeMinor : undefined,
      netMinor: order.netMinor,
      taxMinor: order.taxMinor,
      totalMinor: order.totalMinor,
    };
  }

  // ------------------------------------------------------------------
  // المساعدات
  // ------------------------------------------------------------------

  /** قناةُ الطابعة: tcp على عنوانها، وdummy تجرع، وusb ترفض حتى العتاد. */
  private transportOf(
    channel: 'tcp' | 'usb' | 'dummy',
    address: string | null,
  ): PrintTransport {
    if (channel === 'tcp') {
      if (address === null || address === '') {
        throw new Error(
          'A tcp printer without an address cannot take the bytes',
        );
      }
      const [host, port] = address.split(':');
      return createTcpTransport({
        host: host ?? '',
        port: Number(port ?? 9100),
        timeoutMs: 8_000,
      });
    }
    if (channel === 'dummy') {
      return createFakeTransport();
    }
    throw new Error('The usb channel waits for the hardware (M2-11 and later)');
  }

  private emitJobStatus(
    scope: OrderScope,
    job: PrintJobRow,
    status: 'queued' | 'printing' | 'done' | 'failed',
  ): void {
    this.realtime.emitToRoom(roomsOf.pos(scope.branchId), 'print.status', {
      jobId: job.id,
      orderId: job.orderId,
      kind: job.kind,
      status,
      attempts: job.attempts,
      lastError: job.lastError,
    });
  }

  private toJobDto(job: PrintJobRow): PrintJobDto {
    return {
      id: job.id,
      printerId: job.printerId,
      orderId: job.orderId,
      kind: job.kind,
      status: job.status,
      attempts: job.attempts,
      payload: (job.payload ?? undefined) as PrintJobDto['payload'],
      lastError: job.lastError,
      createdAt: job.createdAt.toISOString(),
      printedAt: job.printedAt?.toISOString() ?? null,
    };
  }

  private async mustFindOrder(
    scope: OrderScope,
    orderId: string,
    executor: Db = this.db.db,
  ): Promise<OrderRow> {
    const row = await this.repo.orderOf(executor, scope, orderId);
    if (row === undefined) {
      throw new AppError(
        ERROR_CODES.orderNotFound,
        'The order is not in this branch',
        {
          details: { orderId },
        },
      );
    }
    return row;
  }

  private async mustFindJob(
    scope: OrderScope,
    jobId: string,
  ): Promise<PrintJobRow> {
    const job = await this.repo.findJob(this.db.db, scope, jobId);
    if (job === undefined) {
      throw new Error('The print job answered no row');
    }
    return job;
  }

  /** نطاقُ المستدعي، كما تحلّه بقية الخدمات من مستخدمه أو من العقدة. */
  private async resolveScope(user: AuthUser): Promise<OrderScope> {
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
    if (node?.tenantId !== user.tenantId || node.branchId === null) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to print in yet',
      );
    }
    return { tenantId: user.tenantId, branchId: node.branchId };
  }

  /** نطاقُ العامل: الفرع هو فرع العقدة من `node_settings` (§5.2). */
  private async nodeScope(): Promise<OrderScope> {
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (
      node?.tenantId === undefined ||
      node.tenantId === null ||
      node.branchId === null
    ) {
      // لا فرع بعد: لا طابورَ ولا عامل.
      throw new Error('No branch exists for the print worker to serve');
    }
    return { tenantId: node.tenantId, branchId: node.branchId };
  }
}

/** ملخصُ المعدلات كما حُفظ على الطلب، بنسبةٍ تقرأها الورقة. */
function taxByRateOf(
  order: OrderRow,
): Array<{ label: string; netMinor: number; taxMinor: number }> {
  const rates = (order.taxByRate ?? []) as Array<{
    taxRateBp: number;
    netMinor: number;
    taxMinor: number;
  }>;
  return rates.map((rate) => ({
    label: `${rate.taxRateBp / 100}%`,
    netMinor: rate.netMinor,
    taxMinor: rate.taxMinor,
  }));
}
