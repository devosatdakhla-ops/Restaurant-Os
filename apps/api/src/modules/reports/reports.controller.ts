import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import {
  type AdjustmentsReportDto,
  adjustmentsReportSchema,
  auditLogListSchema,
  type AuditLogRowDto,
  type AuditLogsQuery,
  auditLogsQuerySchema,
  type SalesReportDto,
  salesReportSchema,
  type TendersReportDto,
  tendersReportSchema,
  type VatReportDto,
  vatReportSchema,
} from '@ros/shared/schemas/reports';
import * as ExcelJS from 'exceljs';
import type { Response } from 'express';
import PDFDocument from 'pdfkit';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { ReportsService, toCsv } from './reports.service.js';
import { branchDay } from './reports.service.js';

/** تحويلُ مدى التقرير من معاملات الاستعلام، والافتراضيُّ JSON. السؤالُ نفسه
 * على الطرفين: الفرعُ يسأل بالمدى وحده، والسحابةُ تسمّي فرعها متى أرادت
 * التفصيل (M4-8) — فالعقدُ واحدٌ يقرأه كلا الرمزين. */
function parseRange(query: Record<string, unknown>): {
  from: string;
  to: string;
  format: 'json' | 'csv' | 'xlsx' | 'pdf';
  branchId?: string;
} {
  const from = typeof query.from === 'string' ? query.from : '';
  const to = typeof query.to === 'string' ? query.to : '';
  const format =
    query.format === 'csv' || query.format === 'xlsx' || query.format === 'pdf'
      ? query.format
      : 'json';
  return { from, to, format };
}

/**
 * تقاريرُ المكتب (M4) خلف `reports.read`، وسجلُّ الحركات خلف `audit.read`،
 * كما في الخريطة (§5.7): قراءةٌ فقط بلا تعديل، وCSV يُبنى من الجدولِ
 * الرئيسِ لكل تقرير بأعمدةٍ عربيةٍ يقرؤها Excel كما يقرؤها قارئُ النصوص.
 */
@Controller()
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @Can(PermissionPolicy, 'reports.read')
  @Get('reports/sales')
  async sales(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<SalesReportDto | void> {
    const range = parseRange(query);
    const report = salesReportSchema.parse(
      await this.reports.sales(user, range),
    );
    const headers = [
      'المعرّف',
      'الاسم',
      'الكمية',
      'قبل الخصم',
      'الخصم',
      'الإجمالي',
    ];
    const rows = report.byItem.map((row) => [
      row.itemId,
      row.name,
      row.quantity,
      row.grossMinor / 100,
      row.discountMinor / 100,
      row.totalMinor / 100,
    ]);
    if (range.format === 'xlsx') {
      await this.sendWorkbook(res, 'sales', headers, rows);
      return;
    }
    if (range.format === 'pdf') {
      this.sendPdf(res, 'sales', headers, rows);
      return;
    }
    if (range.format === 'csv') {
      this.sendCsv(res, 'sales', toCsv(headers, rows));
      return;
    }
    res.json(report);
  }

  @Can(PermissionPolicy, 'reports.read')
  @Get('reports/vat')
  async vat(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<VatReportDto | void> {
    const range = parseRange(query);
    const report = vatReportSchema.parse(await this.reports.vat(user, range));
    const headers = ['المعرّف', 'المعدل %', 'الصافي', 'الضريبة'];
    const rows = report.taxByRate.map((row) => [
      row.taxRateId,
      row.taxRateBp / 100,
      row.netMinor / 100,
      row.taxMinor / 100,
    ]);
    if (range.format === 'xlsx') {
      await this.sendWorkbook(res, 'vat', headers, rows);
      return;
    }
    if (range.format === 'pdf') {
      this.sendPdf(res, 'vat', headers, rows);
      return;
    }
    if (range.format === 'csv') {
      this.sendCsv(res, 'vat', toCsv(headers, rows));
      return;
    }
    res.json(report);
  }

  @Can(PermissionPolicy, 'reports.read')
  @Get('reports/adjustments')
  async adjustments(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<AdjustmentsReportDto | void> {
    const range = parseRange(query);
    const report = adjustmentsReportSchema.parse(
      await this.reports.adjustments(user, range),
    );
    const headers = [
      'النوع',
      'الفاتورة',
      'المبلغ',
      'السبب',
      'الفاعل',
      'التاريخ',
    ];
    const rows: Array<Array<string | number | null>> = [];
    for (const row of report.discounts.rows) {
      rows.push([
        'خصم',
        row.invoiceNumber,
        row.discountMinor / 100,
        null,
        row.createdByName,
        row.createdAt,
      ]);
    }
    for (const row of report.voids.rows) {
      rows.push([
        'إلغاء',
        row.invoiceNumber,
        row.refundedMinor / 100,
        row.voidReason,
        row.createdByName,
        row.voidedAt,
      ]);
    }
    for (const row of report.refunds.rows) {
      rows.push([
        'استرجاع',
        row.invoiceNumber,
        row.amountMinor / 100,
        row.reason,
        row.approverName,
        row.createdAt,
      ]);
    }
    if (range.format === 'xlsx') {
      await this.sendWorkbook(res, 'adjustments', headers, rows);
      return;
    }
    if (range.format === 'pdf') {
      this.sendPdf(res, 'adjustments', headers, rows);
      return;
    }
    if (range.format === 'csv') {
      this.sendCsv(res, 'adjustments', toCsv(headers, rows));
      return;
    }
    res.json(report);
  }

  @Can(PermissionPolicy, 'reports.read')
  @Get('reports/tenders')
  async tenders(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<TendersReportDto | void> {
    const range = parseRange(query);
    const report = tendersReportSchema.parse(
      await this.reports.tenders(user, range),
    );
    const headers = ['الطريقة', 'المأخوذ', 'المسترجع', 'الصافي', 'العدد'];
    const rows = report.byKind.map((row) => [
      row.kind,
      row.paidMinor / 100,
      row.refundedMinor / 100,
      row.collectedMinor / 100,
      row.paymentCount,
    ]);
    if (range.format === 'xlsx') {
      await this.sendWorkbook(res, 'tenders', headers, rows);
      return;
    }
    if (range.format === 'pdf') {
      this.sendPdf(res, 'tenders', headers, rows);
      return;
    }
    if (range.format === 'csv') {
      this.sendCsv(res, 'tenders', toCsv(headers, rows));
      return;
    }
    res.json(report);
  }

  /** سطرُ سجل الحركات، بلا CSV: قائمةٌ تُصفّى كما تشترط شاشة المكتب (M3-8). */
  @Can(PermissionPolicy, 'audit.read')
  @Get('audit-logs')
  async auditLogs(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, unknown>,
  ): Promise<AuditLogRowDto[]> {
    const parsed: AuditLogsQuery = parseBody(auditLogsQuerySchema, query);
    return auditLogListSchema.parse(await this.reports.auditLogs(user, parsed));
  }

  private async sendWorkbook(
    res: Response,
    name: string,
    headers: string[],
    rows: Array<Array<string | number | null>>,
  ): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Restaurant OS';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet(name);
    sheet.addRow(headers);
    sheet.getRow(1).font = { bold: true };
    for (const row of rows) {
      sheet.addRow(row);
    }
    sheet.columns.forEach((column) => {
      column.width = 22;
    });
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'content-type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'content-disposition',
      `attachment; filename="${name}-${branchDay(new Date())}.xlsx"`,
    );
    res.send(Buffer.from(buffer));
  }

  private sendPdf(
    res: Response,
    name: string,
    headers: string[],
    rows: Array<Array<string | number | null>>,
  ): void {
    res.setHeader('content-type', 'application/pdf');
    res.setHeader(
      'content-disposition',
      `attachment; filename="${name}-${branchDay(new Date())}.pdf"`,
    );
    const document = new PDFDocument({
      size: 'A4',
      margin: 36,
      layout: 'landscape',
    });
    document.pipe(res);
    document.fontSize(16).text(`Restaurant OS - ${name}`, { align: 'right' });
    document.moveDown();
    document.fontSize(9);
    document.text(headers.join(' | '), { align: 'right' });
    document.moveDown(0.5);
    for (const row of rows) {
      document.text(row.map((value) => value ?? '').join(' | '), {
        align: 'right',
      });
    }
    document.end();
  }

  /** يجيب CSV برأسه: ترميزٌ صريحٌ واسمُ ملفٍ بيومِ الفرع، والنصُّ يفتح مباشرة. */
  private sendCsv(res: Response, name: string, body: string): void {
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader(
      'content-disposition',
      `attachment; filename="${name}-${branchDay(new Date())}.csv"`,
    );
    res.send(body);
  }
}
