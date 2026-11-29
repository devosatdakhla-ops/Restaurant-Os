import { ERROR_CODES } from '@ros/shared/errors';
import {
  type AdjustmentsReportDto,
  adjustmentsReportSchema,
  auditLogListSchema,
  type AuditLogRowDto,
  type AuditLogsQuery,
  type CloudBranchBoardDto,
  cloudBranchBoardSchema,
  type SalesReportDto,
  salesReportSchema,
  type TendersReportDto,
  tendersReportSchema,
  type VatReportDto,
  vatReportSchema,
} from '@ros/shared/schemas/reports';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';

/**
 * بياناتُ تقارير المكتب (M3-7) وسجلِّ الحركات (M3-8) ولوحةِ السحابة (M4-8):
 * قراءةٌ على الطلب بمدى تاريخٍ بأيام الفرع، والأسئلةُ في المفتاح كي يتجدد
 * كلُّ مدىً سؤالَه، وفرعُ السحابةِ المسمّى يدخل كلَّ سؤالٍ، وتصديرُ CSV
 * يجيب نصَّ الجدولِ الرئيسِ كما يبنيه الخادم.
 */

const REPORTS_CACHE_KEY = ['reports'] as const;

export type ReportKind =
  'sales' | 'vat' | 'adjustments' | 'tenders' | 'branches';

/**
 * يومُ الفرع بإزاحة المغرب الثابتة +01:00 (قرار §9.30): التاريخُ الذي
 * يراه الفرع الآن بصيغة YYYY-MM-DD — الافتراضيُّ في حقول المدى.
 */
export function branchDayToday(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Etc/GMT-1' }).format(
    new Date(),
  );
}

/** صحيحٌ إن كان المدى يرتّب: الابتداءُ قبل الانتهاء أو مساوياً له. */
export function isRangeValid(from: string, to: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(to) &&
    from <= to
  );
}

/** نطاقُ التقرير بفرعِ السحابةِ المسمّى: غائبٌ على الفرع، ويضيّقُ السحابة. */
function rangeUrl(
  path: string,
  from: string,
  to: string,
  branchId?: string,
): string {
  const params = new URLSearchParams({ from, to });
  if (branchId !== undefined) {
    params.set('branchId', branchId);
  }
  return `/api/v1/reports/${path}?${params.toString()}`;
}

/** تقريرُ المبيعات بخمس زوايا تفصيله ومجموعه. */
export function useSalesReport(
  from: string,
  to: string,
  branchId?: string,
): UseQueryResult<SalesReportDto, ApiError> {
  return useQuery({
    queryKey: [
      ...REPORTS_CACHE_KEY,
      'sales',
      from,
      to,
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(rangeUrl('sales', from, to, branchId), salesReportSchema),
    enabled: isRangeValid(from, to),
  });
}

/** ملخصُ الضريبة لكل معدل. */
export function useVatReport(
  from: string,
  to: string,
  branchId?: string,
): UseQueryResult<VatReportDto, ApiError> {
  return useQuery({
    queryKey: [
      ...REPORTS_CACHE_KEY,
      'vat',
      from,
      to,
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(rangeUrl('vat', from, to, branchId), vatReportSchema),
    enabled: isRangeValid(from, to),
  });
}

/** الخصومات والإلغاءات والاسترجاعات مفصّلين. */
export function useAdjustmentsReport(
  from: string,
  to: string,
  branchId?: string,
): UseQueryResult<AdjustmentsReportDto, ApiError> {
  return useQuery({
    queryKey: [
      ...REPORTS_CACHE_KEY,
      'adjustments',
      from,
      to,
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(
        rangeUrl('adjustments', from, to, branchId),
        adjustmentsReportSchema,
      ),
    enabled: isRangeValid(from, to),
  });
}

/** مجاميع طرق الدفع بالمأخوذِ والمسترجعِ والصافي. */
export function useTendersReport(
  from: string,
  to: string,
  branchId?: string,
): UseQueryResult<TendersReportDto, ApiError> {
  return useQuery({
    queryKey: [
      ...REPORTS_CACHE_KEY,
      'tenders',
      from,
      to,
      branchId ?? 'own',
    ] as const,
    queryFn: () =>
      fetchJson(rangeUrl('tenders', from, to, branchId), tendersReportSchema),
    enabled: isRangeValid(from, to),
  });
}

/**
 * لوحةُ الفروع (M4-8): سطرُ كل فرعٍ بأرقامِ نافذته، وحالُ وصله، وآخرُ
 * مزامنة، ومجموعٌ يجمعها جميعاً — مسارٌ للسحابةِ وحدها.
 */
export function useBranchesBoard(
  from: string,
  to: string,
  enabled = true,
): UseQueryResult<CloudBranchBoardDto, ApiError> {
  return useQuery({
    queryKey: [...REPORTS_CACHE_KEY, 'branches', from, to] as const,
    queryFn: () =>
      fetchJson(rangeUrl('branches', from, to), cloudBranchBoardSchema),
    enabled: enabled && isRangeValid(from, to),
  });
}

/** سجلُّ الحركات مصفّى بالأيامِ والمستخدمِ والإجراءِ وحدِّ العدد. */
export function useAuditLogs(
  query: AuditLogsQuery,
): UseQueryResult<AuditLogRowDto[], ApiError> {
  const params = new URLSearchParams();
  if (query.from !== undefined) {
    params.set('from', query.from);
  }
  if (query.to !== undefined) {
    params.set('to', query.to);
  }
  if (query.userId !== undefined) {
    params.set('userId', query.userId);
  }
  if (query.action !== undefined) {
    params.set('action', query.action);
  }
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }
  return useQuery({
    queryKey: [...REPORTS_CACHE_KEY, 'audit', params.toString()] as const,
    queryFn: () =>
      fetchJson(`/api/v1/audit-logs?${params.toString()}`, auditLogListSchema),
  });
}

/**
 * يُنزّل تقريرَ CSV: الخادمُ يجيب نصَّ الجدولِ الرئيسِ برأسه (فواصلُ
 * منقوطةٌ وترويسةُ BOM بأعمدةٍ عربية)، والمتصفحُ يحفظه باسمِ التقرير
 * ومداه كما يسمّي الخادمُ ملفَه.
 */
export async function downloadReportCsv(
  kind: ReportKind,
  from: string,
  to: string,
  branchId?: string,
): Promise<void> {
  return downloadReport(kind, from, to, 'csv', branchId);
}

export async function downloadReport(
  kind: ReportKind,
  from: string,
  to: string,
  format: 'csv' | 'xlsx' | 'pdf',
  branchId?: string,
): Promise<void> {
  const params = new URLSearchParams({ from, to, format });
  if (branchId !== undefined) {
    params.set('branchId', branchId);
  }
  const response = await fetch(`/api/v1/reports/${kind}?${params.toString()}`, {
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new ApiError(
      ERROR_CODES.internalUnexpected,
      response.statusText,
      response.status,
    );
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${kind}-${from}-${to}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
