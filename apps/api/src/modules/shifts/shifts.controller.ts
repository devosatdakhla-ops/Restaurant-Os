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
} from '@nestjs/common';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type CashMovementDto,
  type CashMovementInput,
  cashMovementInputSchema,
  cashMovementSchema,
  type CloseShiftInput,
  type CloseShiftResponseDto,
  closeShiftResponseSchema,
  closeShiftSchema,
  type DrawerOpenInput,
  drawerOpenInputSchema,
  type ForceCloseInput,
  forceCloseSchema,
  type OpenShiftInput,
  openShiftSchema,
  type PrintShiftResponseDto,
  printShiftResponseSchema,
  type ShiftDto,
  type ShiftReportDto,
  shiftReportSchema,
  shiftSchema,
} from '@ros/shared/schemas/shifts';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { ShiftsService } from './shifts.service.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseShiftId(id: string): string {
  // A malformed id is not a row that exists: it is a request the client got
  // wrong, and the validation code says so before the database is asked.
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(
      ERROR_CODES.validationFailed,
      'The shift id is not a UUID',
      {
        details: { shiftId: id },
      },
    );
  }
  return id;
}

/**
 * مساراتُ الورديات (M3-2) كما في الخريطة (§5.7): الافتتاح والحالية خلف
 * `shifts.open`، والإغلاق خلف `shifts.close`، والقسريُّ خلف `shifts.force_close`
 * (والموافقةُ داخله نفسه)، وتقريرُ X خلف `reports.read` — والتقاريرُ تُقرأ
 * على الطلب، فلا ثقلَ في مسار البيع.
 */
@Controller()
export class ShiftsController {
  constructor(@Inject(ShiftsService) private readonly shifts: ShiftsService) {}

  @Can(PermissionPolicy, 'shifts.open')
  @Post('shifts')
  @HttpCode(201)
  async open(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<ShiftDto> {
    const input: OpenShiftInput = parseBody(openShiftSchema, body);
    return shiftSchema.parse(await this.shifts.open(user, input));
  }

  @Can(PermissionPolicy, 'shifts.open')
  @Get('shifts/current')
  async current(
    @CurrentUser() user: AuthUser,
  ): Promise<{ shift: ShiftDto | null }> {
    // ظرفٌ صريح: الشاشةُ تسأل «هل للجهاز وردية؟» فيجاب بـnull لا بجسمٍ فارغ.
    const shift = await this.shifts.current(user);
    return { shift: shift === null ? null : shiftSchema.parse(shift) };
  }

  @Can(PermissionPolicy, 'shifts.close')
  @Post('shifts/:id/close')
  async close(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<CloseShiftResponseDto> {
    const shiftId = parseShiftId(rawId);
    const input: CloseShiftInput = parseBody(closeShiftSchema, body);
    return closeShiftResponseSchema.parse(
      await this.shifts.close(user, shiftId, input),
    );
  }

  @Can(PermissionPolicy, 'shifts.force_close')
  @Post('shifts/:id/force-close')
  async forceClose(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
    @Body() body: unknown,
  ): Promise<CloseShiftResponseDto> {
    const shiftId = parseShiftId(rawId);
    const input: ForceCloseInput = parseBody(forceCloseSchema, body);
    return closeShiftResponseSchema.parse(
      await this.shifts.forceClose(user, shiftId, input),
    );
  }

  // تقريرُ الوردية خلف `shifts.close` لا `reports.read` (قرار §9.29): صاحبُ
  // الدرجِ يعدُّ على ضوئه قبل الإغلاق، وتقاريرُ اليوم بعيداً في لوحةِ
  // التحكم خلف `reports.read`.
  @Can(PermissionPolicy, 'shifts.close')
  @Get('shifts/:id/x-report')
  async xReport(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<ShiftReportDto> {
    const shiftId = parseShiftId(rawId);
    return shiftReportSchema.parse(await this.shifts.report(user, shiftId));
  }

  /** طباعةُ X على الورق (M3-5): مهمةٌ دائمةٌ تحمل التقريرَ لحظةَ الطلب. */
  @Can(PermissionPolicy, 'shifts.close')
  @Post('shifts/:id/print-x')
  async printX(
    @CurrentUser() user: AuthUser,
    @Param('id') rawId: string,
  ): Promise<PrintShiftResponseDto> {
    const shiftId = parseShiftId(rawId);
    return printShiftResponseSchema.parse(
      await this.shifts.printX(user, shiftId),
    );
  }

  // حركاتُ النقد وفتح الدرج (M3-3): كلُّ كتابةٍ موافقتُها داخل معاملتِها
  // في الخدمة، والطابعةُ تتبع ما وقع بعد التثبيت.
  @Can(PermissionPolicy, 'cash.move')
  @Post('cash-movements')
  @HttpCode(201)
  async cashMovement(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<CashMovementDto> {
    const input: CashMovementInput = parseBody(cashMovementInputSchema, body);
    return cashMovementSchema.parse(
      await this.shifts.cashMovement(user, input),
    );
  }

  @Can(PermissionPolicy, 'drawer.open')
  @Post('drawer/open')
  @HttpCode(201)
  async drawerOpen(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
  ): Promise<CashMovementDto> {
    const input: DrawerOpenInput = parseBody(drawerOpenInputSchema, body);
    return cashMovementSchema.parse(await this.shifts.drawerOpen(user, input));
  }
}
