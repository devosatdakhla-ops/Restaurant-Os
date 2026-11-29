import { Inject, Injectable } from '@nestjs/common';
import {
  cashMovements,
  type Db,
  nodeSettings,
  type ShiftCountsJson,
  shifts as shiftsTable,
  type ShiftZReportJson,
  users as usersTable,
} from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type CashMovementDto,
  type CashMovementInput,
  type CloseShiftInput,
  type CloseShiftResponseDto,
  type DrawerOpenInput,
  type ForceCloseInput,
  type OpenShiftInput,
  type PrintShiftResponseDto,
  type ShiftDto,
  type ShiftReportDto,
} from '@ros/shared/schemas/shifts';
import { and, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { ApprovalService } from '../audit/approval.service.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import { type OrderScope } from '../orders/orders.repository.js';
import { PrintingService } from '../printing/printing.service.js';
import { roomsOf } from '../realtime/realtime.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import {
  type ShiftLedger,
  type ShiftScope,
  ShiftsRepository,
} from './shifts.repository.js';

const shiftNotFound = (): AppError =>
  new AppError(
    ERROR_CODES.shiftNotFound,
    'The shift was not found in this branch',
  );
const shiftNotOpen = (): AppError =>
  new AppError(ERROR_CODES.shiftNotOpen, 'The shift is not open');

/**
 * الورديات (M3-2): الافتتاح بمبلغه، والوردية الحالية للجهاز، والإغلاق
 * بجردٍ لكل طريقةٍ يحسب الفرق — والموافقة داخل معاملة الإجراء حين يتجاوز
 * الفرق حدَّ الفرع — والإغلاقُ القسري بسبب، وتقريرُ X حيٌّ في أي وقت،
 * وتقريرُ Z يُخزن مع الإغلاق فلا يُعاد ولا يُحسب ثانية.
 *
 * القواعد التي يحفظها:
 *
 * - **الإغلاق كتابةٌ واحدة.** الجردُ والفرقُ وتقريرُ Z يجتمعون في معاملة
 *   واحدة تحدّث الصفُّ بثلاثته معاً؛ فشلٌ يعيد كل شيء، والفريزُ لا يقبله.
 * - **الفرقُ فوق الحد يطلب موافقته.** رمزُ من يجيب عن الدرج — صاحب
 *   `shifts.force_close` (قرار §9.29) — داخل المعاملة، فلا فرقٌ كبير
 *   يمرّ باسمٍ لا يملك الجواب.
 * - **البيع يُطبع على ورديةٍ مفتوحة.** `resolveSellingShift` يقرأ قاعدة
 *   الفرع: مشترطةً فلا بيع بلا وردية، والخلافُ يبيع بلا طابع.
 */
@Injectable()
export class ShiftsService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(ShiftsRepository) private readonly repo: ShiftsRepository,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(PrintingService) private readonly printing: PrintingService,
    // صندوق المزامنة (M4-4): فتحُ الوردية وإغلاقُها وحركاتُ نقدٍ تصعد
    // إلى السحابة بأحداثها المسطرة في معاملاتها.
  ) {}

  /**
   * نطاقُ المستدعي، كما تحلّه بقية الخدمات: مستخدمٌ مرتبطٌ بفرعٍ يعمل
   * فيه، ومن دون ربطٍ يعمل على فرع الخادم — مستخدمٌ بلا فرعٍ بعدُ لا
   * ورديةَ له، وهذا خطأ الإعداد لا خطأ صمت.
   */
  private async scopeOf(user: AuthUser): Promise<ShiftScope> {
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
        'No branch exists to open a shift in yet',
      );
    }
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  // ------------------------------------------------------------------
  // الافتتاح والحالية
  // ------------------------------------------------------------------

  /**
   * يفتح وردية على جهاز الجلسة بمبلغه الافتتاحي: جهازٌ بلا جهازٍ في الجلسة
   * لا يفتح درجاً، وجهازٌ يحمل ورديةً مفتوحةً يُرفض — والقاعدةُ الفريدة
   * تصدّ السباق إن جاء اثنان معاً.
   */
  async open(user: AuthUser, input: OpenShiftInput): Promise<ShiftDto> {
    const scope = await this.scopeOf(user);
    if (user.deviceId === null) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'A shift opens on the device the session works on',
        { details: { deviceId: 'required' } },
      );
    }

    const existing = await this.repo.findOpenByDevice(
      this.db.db,
      scope,
      user.deviceId,
    );
    if (existing !== undefined) {
      throw new AppError(
        ERROR_CODES.shiftAlreadyOpen,
        'The device already holds an open shift',
        {
          details: { shiftId: existing.id },
        },
      );
    }

    const row = {
      id: uuidv7(),
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      deviceId: user.deviceId,
      openedBy: user.id,
      openingFloatMinor: input.openingFloatMinor,
    };
    try {
      await this.db.db.transaction(async (tx) => {
        await tx.insert(shiftsTable).values(row);
        await this.audit.log(
          {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            actorUserId: user.id,
            action: AUDIT_ACTIONS.shiftsOpened,
            entityType: 'shift',
            entityId: row.id,
            diff: { after: { openingFloatMinor: input.openingFloatMinor } },
            deviceId: user.deviceId,
          },
          tx,
        );
        // صندوق المزامنة (M4-4): حدثُ الافتتاح في معاملته، بالوردية كما
        // حفظتها القاعدة — والتقرير بnull ما دامت مفتوحة.
      });
    } catch (error) {
      // السباقُ الذي فات الفحص يجيبه الفهرسُ الفريد: الورديةُ الأولى هي التي
      // فتحت، والثانية تُرفض برمزها المعروف لا بخطأ قاعدة بيانات.
      if (`${error}`.includes('shifts_device_open_key')) {
        throw new AppError(
          ERROR_CODES.shiftAlreadyOpen,
          'The device already holds an open shift',
        );
      }
      throw error;
    }

    const shift = await this.mustFind(scope, row.id);
    this.emitShift(user, shift.id, 'opened');
    return this.toDto(scope, shift);
  }

  /** الوردية المفتوحة لجهاز الجلسة: بلا ورديةٍ يجيب بلا شيء. */
  async current(user: AuthUser): Promise<ShiftDto | null> {
    const scope = await this.scopeOf(user);
    if (user.deviceId === null) {
      return null;
    }
    const row = await this.repo.findOpenByDevice(
      this.db.db,
      scope,
      user.deviceId,
    );
    return row === undefined ? null : this.toDto(scope, row);
  }

  // ------------------------------------------------------------------
  // الإغلاق العادي والقسري
  // ------------------------------------------------------------------

  /**
   * يغلق الوردية بالجرد: الحسابُ داخل المعاملة، والفرقُ فوق الحد يطلب رمز
   * موافقته، والصفُّ يُحدَّث بثلاثته — الجردُ والفرقُ وتقرير Z — وسطرُ
   * الحركة يكتب في المعاملة نفسها.
   */
  async close(
    user: AuthUser,
    shiftId: string,
    input: CloseShiftInput,
  ): Promise<CloseShiftResponseDto> {
    const scope = await this.scopeOf(user);
    const context = await this.repo.getBranchShiftContext(this.db.db, scope);

    const report = await this.db.db.transaction(async (tx) => {
      const row = await this.mustFindOpen(scope, shiftId, tx);
      const ledger = await this.repo.readLedger(tx, scope, shiftId);
      const draft = reportOf(row, ledger, input.countedByKind);

      // الفرقُ فوق حدِّ الفرع موافقته داخل المعاملة: رمزُ من يجيب عن الدرج.
      const variance = Math.abs(draft.varianceMinor ?? 0);
      const needsApproval = variance > context.cashVarianceLimitMinor;
      const approval = needsApproval
        ? await this.approvals.approve(
            {
              pin: input.approval?.pin,
              permission: 'shifts.force_close',
              tenantId: user.tenantId,
            },
            tx,
          )
        : undefined;

      await tx
        .update(shiftsTable)
        .set({
          closedAt: new Date(),
          closedBy: user.id,
          closeMode: 'normal',
          countedByKind: input.countedByKind,
          zReport: draft as ShiftZReportJson,
        })
        .where(eq(shiftsTable.id, shiftId));

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval?.approverUserId ?? null,
          action: AUDIT_ACTIONS.shiftsClosed,
          entityType: 'shift',
          entityId: shiftId,
          reason: needsApproval ? 'الفرق تجاوز الحد' : null,
          diff: {
            before: { status: 'open' },
            after: {
              status: 'closed',
              varianceMinor: draft.varianceMinor,
              countedByKind: input.countedByKind,
            },
          },
          deviceId: user.deviceId,
        },
        tx,
      );
      // صندوق المزامنة (M4-4): حدثُ الإغلاق في معاملته، بتقرير Z كما خُزن
      // — ما صعد هو ما طبُع وما تقرأه السحابة لاحقاً لا يتكرر ولا يتغير.

      return draft;
    });

    const shift = await this.mustFind(scope, shiftId);
    this.emitShift(user, shiftId, 'closed');
    const dto = await this.toDto(scope, shift);
    // تقريرُ Z يُطبع مرةً واحدةً عند إغلاقِه: مهمةٌ دائمةٌ بعد التثبيت —
    // الطابعةُ الغائبةُ شأنُ العامل لا شأنُ الإغلاق.
    await this.printing.enqueueShiftReport(scope, shiftId, 'z', {
      ...report,
      kind: 'z',
    });
    return { shift: dto, report: { ...report, kind: 'z' } };
  }

  /**
   * يغلق الوردية قسراً بسببٍ وموافقة: بلا جردٍ يُقبل — الجردُ انتهى أمره
   * حين يُغلق بالقوة — وتقريرُ Z يجيب بلا عدٍّ ولا فرق، ويُطبع كما يُطبع
   * الإغلاقُ العادي: ورقةٌ واحدةٌ لا تُعاد.
   */
  async forceClose(
    user: AuthUser,
    shiftId: string,
    input: ForceCloseInput,
  ): Promise<CloseShiftResponseDto> {
    const scope = await this.scopeOf(user);
    const report = await this.db.db.transaction(async (tx) => {
      const row = await this.mustFindOpen(scope, shiftId, tx);
      const ledger = await this.repo.readLedger(tx, scope, shiftId);
      const draft = reportOf(row, ledger, null);

      // الموافقة داخل معاملة الإجراء: رمزُ صاحب `shifts.force_close`.
      const approval = await this.approvals.approve(
        {
          pin: input.approval.pin,
          permission: 'shifts.force_close',
          tenantId: user.tenantId,
        },
        tx,
      );

      await tx
        .update(shiftsTable)
        .set({
          closedAt: new Date(),
          closedBy: approval.approverUserId,
          closeMode: 'forced',
          closeReason: input.reason,
          countedByKind: null,
          zReport: draft as ShiftZReportJson,
        })
        .where(eq(shiftsTable.id, shiftId));

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval.approverUserId,
          action: AUDIT_ACTIONS.shiftsForceClosed,
          entityType: 'shift',
          entityId: shiftId,
          reason: input.reason,
          diff: {
            before: { status: 'open' },
            after: { status: 'closed', closeMode: 'forced' },
          },
          deviceId: user.deviceId,
        },
        tx,
      );
      // صندوق المزامنة (M4-4): حدثُ الإغلاق القسري في معاملته، بتقريره
      // بلا جردٍ كما خُزن.

      return draft;
    });

    const shift = await this.mustFind(scope, shiftId);
    this.emitShift(user, shiftId, 'closed');
    const dto = await this.toDto(scope, shift);
    await this.printing.enqueueShiftReport(scope, shiftId, 'z', {
      ...report,
      kind: 'z',
    });
    return { shift: dto, report: { ...report, kind: 'z' } };
  }

  // ------------------------------------------------------------------
  // التقارير
  // ------------------------------------------------------------------

  /**
   * تقريرُ X حيٌّ في أي وقتٍ من حياة الوردية، وتقريرُ Z قراءةٌ من المخزن
   * لا حسابٌ ثانٍ — فالمغلقُ مجمدٌ وتقريرُه معه.
   */
  async report(user: AuthUser, shiftId: string): Promise<ShiftReportDto> {
    const scope = await this.scopeOf(user);
    const row = await this.mustFind(scope, shiftId);
    if (row.zReport !== null) {
      return { ...row.zReport, kind: 'z' };
    }
    const ledger = await this.repo.readLedger(this.db.db, scope, shiftId);
    return reportOf(row, ledger, null);
  }

  /**
   * يطبع تقريرَ X على الورق: مهمةٌ دائمةٌ تحمل التقريرَ الحيَّ لحظةَ
   * الطلب — فما يراه الكاشيرُ على الشاشةِ هو ما يخرج على الورقة. والـX
   * على ورديةٍ مغلقةٍ رفضٌ: الورقةُ المطبوعةُ لا تُعاد، والـZ طبعت عند
   * إغلاقِه.
   */
  async printX(
    user: AuthUser,
    shiftId: string,
  ): Promise<PrintShiftResponseDto> {
    const scope = await this.scopeOf(user);
    const row = await this.mustFind(scope, shiftId);
    if (row.closedAt !== null) {
      throw shiftNotOpen();
    }
    const ledger = await this.repo.readLedger(this.db.db, scope, shiftId);
    const report = reportOf(row, ledger, null);
    const job = await this.printing.enqueueShiftReport(scope, shiftId, 'x', {
      ...report,
      kind: 'x',
    });
    return { jobId: job.id };
  }

  // ------------------------------------------------------------------
  // حركات النقد وفتح الدرج (M3-3)
  // ------------------------------------------------------------------

  /**
   * يدخل نقداً أو يخرجه بسببٍ وموافقة: الموافقة داخل معاملة الحركة برمز
   * صاحب `cash.move`، وسطرُ الحركة يُكتب في المعاملة نفسها — فشلٌ يترك لا
   * شيء — ونبضةُ الدرج تُدخل بعد التثبيت، والدرجُ فتح فليُفتح.
   */
  async cashMovement(
    user: AuthUser,
    input: CashMovementInput,
  ): Promise<CashMovementDto> {
    const scope = await this.scopeOf(user);
    const row = await this.db.db.transaction(async (tx) => {
      const shift = await this.mustFindOpen(scope, input.shiftId, tx);
      const approval = await this.approvals.approve(
        {
          pin: input.approval.pin,
          permission: 'cash.move',
          tenantId: user.tenantId,
        },
        tx,
      );
      const id = uuidv7();
      await tx.insert(cashMovements).values({
        id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        shiftId: shift.id,
        kind: input.kind,
        amountMinor: input.amountMinor,
        reason: input.reason,
        approverId: approval.approverUserId,
        deviceId: user.deviceId,
        createdBy: user.id,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval.approverUserId,
          action: AUDIT_ACTIONS.cashMoved,
          entityType: 'shift',
          entityId: shift.id,
          reason: input.reason,
          diff: { kind: input.kind, amountMinor: input.amountMinor },
          deviceId: user.deviceId,
        },
        tx,
      );
      // صندوق المزامنة (M4-4): حدثُ الحركة في معاملتها — حقائقها الخام
      // بلا أسماء الناس، فالسحابة تجمع أرقاماً لا شخصيات.

      return {
        id,
        shiftId: shift.id,
        approverName: await this.nameOf(tx, scope, approval.approverUserId),
      };
    });

    // نبضةُ الدرج بعد التثبيت: المعاملة منتهية، والطابعة تتبع ما وقع.
    await this.printing.enqueueDrawerPulse(scope);
    this.emitShift(user, row.shiftId, 'open');
    return {
      id: row.id,
      shiftId: row.shiftId,
      kind: input.kind,
      amountMinor: input.amountMinor,
      reason: input.reason,
      approverName: row.approverName,
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * يفتح الدرج دون بيع بموافقة صاحب `drawer.open`: سطرٌ بمبلغِ صفر في
   * دفتر الحركات، وسطرُ حركته، ونبضةُ درجٍ بعد التثبيت — فالفتحُ عمليّة
   * مسجلة لا لحظة عشوائية.
   */
  async drawerOpen(
    user: AuthUser,
    input: DrawerOpenInput,
  ): Promise<CashMovementDto> {
    const scope = await this.scopeOf(user);
    const row = await this.db.db.transaction(async (tx) => {
      const shift = await this.mustFindOpen(scope, input.shiftId, tx);
      const approval = await this.approvals.approve(
        {
          pin: input.approval.pin,
          permission: 'drawer.open',
          tenantId: user.tenantId,
        },
        tx,
      );
      const id = uuidv7();
      await tx.insert(cashMovements).values({
        id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        shiftId: shift.id,
        kind: 'drawer_open',
        amountMinor: 0,
        reason: input.reason ?? null,
        approverId: approval.approverUserId,
        deviceId: user.deviceId,
        createdBy: user.id,
      });
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval.approverUserId,
          action: AUDIT_ACTIONS.drawerOpened,
          entityType: 'shift',
          entityId: shift.id,
          reason: input.reason ?? null,
          diff: { kind: 'drawer_open' },
          deviceId: user.deviceId,
        },
        tx,
      );
      // صندوق المزامنة (M4-4): حدثُ فتح الدرج في معاملته، كما الحركة.

      return {
        id,
        shiftId: shift.id,
        approverName: await this.nameOf(tx, scope, approval.approverUserId),
      };
    });

    await this.printing.enqueueDrawerPulse(scope);
    this.emitShift(user, row.shiftId, 'open');
    return {
      id: row.id,
      shiftId: row.shiftId,
      kind: 'drawer_open',
      amountMinor: 0,
      reason: input.reason ?? null,
      approverName: row.approverName,
      createdAt: new Date().toISOString(),
    };
  }

  /** اسمُ مستخدمٍ كما تقرأه الشاشة، بلا انقطاعٍ في المعاملة. */
  private async nameOf(
    executor: Db,
    scope: ShiftScope,
    userId: string | null,
  ): Promise<string | null> {
    if (userId === null) {
      return null;
    }
    const [user] = await executor
      .select({ displayName: usersTable.displayName })
      .from(usersTable)
      .where(
        and(eq(usersTable.tenantId, scope.tenantId), eq(usersTable.id, userId)),
      )
      .limit(1);
    return user?.displayName ?? null;
  }

  /**
   * صندوق المزامنة (M4-4): حدثُ الوردية في معاملة كتابتها — حقائقها الخام
   * وتقريرُها المحفوظ لا أسماءُ الناس، فالسحابة تجمع أرقاماً لا شخصيات.
   */
  // ------------------------------------------------------------------
  // ما يخدم البيع: طابعُ الوردية على الطلبات والدفعات
  // ------------------------------------------------------------------

  /**
   * يقرأ قاعدةَ الفرع وورديةَ جهاز الجلسة: بيعٌ على فرعٍ يشترط ورديةً
   * يُرفض بلا وردية، وما سوى ذلك يبيع طابعاً أو بلا طابع. لا معاملة هنا:
   * البيعُ يمرر المعرّف إلى معاملتِه.
   */
  async resolveSellingShift(
    db: Db,
    scope: OrderScope,
    user: AuthUser,
  ): Promise<string | null> {
    if (user.deviceId === null) {
      // جلسةُ مكتبٍ بلا جهازٍ لا تبيع على فرعٍ مشترطٍ بالوردية.
      return null;
    }
    const open = await this.repo.findOpenByDevice(db, scope, user.deviceId);
    if (open !== undefined) {
      return open.id;
    }
    const context = await this.repo.getBranchShiftContext(db, scope);
    if (context.requireOpenShift) {
      throw new AppError(
        ERROR_CODES.shiftRequired,
        'The branch requires an open shift to sell',
      );
    }
    return null;
  }

  /**
   * ورديةُ جهاز الجلسة المفتوحة، بلا قاعدةٍ ولا رفض: طابعُ الاسترجاع
   * والإلغاء — ما أُغلق الدرجُ يعود نقوده على ورديةٍ سابقة، والمالُ لا
   * يُحجبُ انتظارَ افتتاح.
   */
  async openShiftIdOf(
    db: Db,
    scope: OrderScope,
    deviceId: string | null,
  ): Promise<string | null> {
    if (deviceId === null) {
      return null;
    }
    const open = await this.repo.findOpenByDevice(db, scope, deviceId);
    return open?.id ?? null;
  }

  // ------------------------------------------------------------------
  // الداخلية
  // ------------------------------------------------------------------

  private async mustFind(scope: ShiftScope, shiftId: string) {
    const row = await this.repo.findById(this.db.db, scope, shiftId);
    if (row === undefined) {
      throw shiftNotFound();
    }
    return row;
  }

  private async mustFindOpen(scope: ShiftScope, shiftId: string, executor: Db) {
    const row = await this.repo.findById(executor, scope, shiftId);
    if (row === undefined) {
      throw shiftNotFound();
    }
    if (row.closedAt !== null) {
      throw shiftNotOpen();
    }
    return row;
  }

  private async toDto(
    scope: ShiftScope,
    row: typeof shiftsTable.$inferSelect,
  ): Promise<ShiftDto> {
    const names = await this.repo.namesOf(this.db.db, scope, row);
    return {
      id: row.id,
      deviceId: row.deviceId,
      deviceName: names.deviceName,
      openedAt: row.openedAt.toISOString(),
      openedByName: names.openedByName,
      openingFloatMinor: row.openingFloatMinor,
      status: row.closedAt === null ? 'open' : 'closed',
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: names.closedByName,
      closeMode: row.closeMode,
      closeReason: row.closeReason,
    };
  }

  /** بثُّ حدث الوردية إلى غرفة نقاط البيع: فتحٌ وإغلاقٌ وحركةٌ يقرؤها الكاشير. */
  private emitShift(
    user: AuthUser,
    shiftId: string,
    state: 'opened' | 'closed' | 'open',
  ): void {
    if (user.branchId === null) {
      return;
    }
    this.realtime.emitToRoom(roomsOf.pos(user.branchId), 'shift.updated', {
      shiftId,
      state,
    });
  }
}

/**
 * يبني التقرير من الدفتر: المبيعات كما جمعتها الطلبات، والمسترجع كما
 * جمعته أسطرُ الاسترجاع، والمقبوض لكل طريقة، وحسابُ النقد — الافتتاحي
 * زائد المضاف ناقص المصروف والمقبوض النقدي صافي الاسترجاع. الجردُ يأتي
 * من الإغلاق لا من هنا: X يجيب بلا جردٍ أبداً، والقسريُّ كذلك.
 */
function reportOf(
  row: typeof shiftsTable.$inferSelect,
  ledger: ShiftLedger,
  countedByKind: ShiftCountsJson | null,
): ShiftReportDto {
  const expectedCashMinor =
    row.openingFloatMinor +
    ledger.cashInMinor -
    ledger.cashOutMinor +
    (ledger.collectedByKind['cash'] ?? 0);
  return {
    shiftId: row.id,
    kind: 'x',
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    closeMode: row.closeMode,
    grossMinor: ledger.orders.grossMinor,
    discountMinor: ledger.orders.discountMinor,
    netMinor: ledger.orders.netMinor,
    taxMinor: ledger.orders.taxMinor,
    totalMinor: ledger.orders.totalMinor,
    refundedMinor: ledger.refundedMinor,
    collectedByKind: ledger.collectedByKind,
    taxByRate: ledger.taxByRate,
    orderCount: ledger.orders.count,
    openingFloatMinor: row.openingFloatMinor,
    cashInMinor: ledger.cashInMinor,
    cashOutMinor: ledger.cashOutMinor,
    expectedCashMinor,
    countedByKind,
    varianceMinor:
      countedByKind === null
        ? null
        : (countedByKind['cash'] ?? 0) - expectedCashMinor,
  };
}
