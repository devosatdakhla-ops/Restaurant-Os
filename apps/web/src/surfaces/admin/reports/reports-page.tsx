import { formatMoney } from '@ros/shared/format-money';
import type { Lang } from '@ros/shared/locales';
import { minor } from '@ros/shared/money';
import { Button, Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  branchDayToday,
  downloadReport,
  isRangeValid,
  type ReportKind,
  useAdjustmentsReport,
  useSalesReport,
  useTendersReport,
  useVatReport,
} from '../../../features/reports/reports-data.js';

/**
 * تقاريرُ لوحة التحكم (M3-7): مدىُ تاريخٍ بأيام الفرع، ولوحةُ اليومِ
 * بمجاميعها ومتوسطِ الطلب، والمبيعاتُ حسب الصنفِ والفئةِ والموظفِ
 * والساعةِ واليوم، وملخصُ الضريبةِ لكل معدل، وطرقُ الدفعِ بالمأخوذِ
 * والمسترجعِ والصافي، والخصوماتُ والإلغاءاتُ والاسترجاعاتُ مفصّلين —
 * والمبالغُ كلها بالدرهمِ بالتنسيق المغربي، وCSVُ كل تقريرٍ يُنزّل
 * من الجدولِ الرئيسِ كما بناها الخادم.
 */
export function ReportsPage() {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'fr' ? 'fr' : 'ar';
  const money = (amount: number): string => formatMoney(minor(amount), lang);

  const branchId: string | undefined = undefined;

  const [from, setFrom] = useState(branchDayToday());
  const [to, setTo] = useState(branchDayToday());
  const [csvError, setCsvError] = useState<string | null>(null);

  const rangeValid = isRangeValid(from, to);
  const sales = useSalesReport(from, to, branchId);
  const vat = useVatReport(from, to, branchId);
  const tenders = useTendersReport(from, to, branchId);
  const adjustments = useAdjustmentsReport(from, to, branchId);

  const failed =
    (sales.isError ? sales.error : undefined) ??
    (vat.isError ? vat.error : undefined) ??
    (tenders.isError ? tenders.error : undefined) ??
    (adjustments.isError ? adjustments.error : undefined);

  const download = async (
    kind: ReportKind,
    format: 'csv' | 'xlsx' | 'pdf' = 'csv',
  ): Promise<void> => {
    setCsvError(null);
    try {
      await downloadReport(kind, from, to, format, branchId);
    } catch {
      setCsvError(t('admin.reports.csvFailed'));
    }
  };

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-fg">{t('admin.reports.title')}</h1>

      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-surface-raised p-4">
        <Input
          label={t('admin.reports.from')}
          type="date"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          className="w-44"
        />
        <Input
          label={t('admin.reports.to')}
          type="date"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          className="w-44"
        />
        {!rangeValid ? (
          <p className="text-sm text-danger">
            {t('admin.reports.rangeInvalid')}
          </p>
        ) : null}
        {rangeValid ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void download('sales', 'csv')}
            >
              {t('admin.reports.downloadCsv')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void download('sales', 'xlsx')}
            >
              Excel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void download('sales', 'pdf')}
            >
              PDF
            </Button>
          </div>
        ) : null}
        {csvError !== null ? (
          <p role="alert" className="text-sm text-danger">
            {csvError}
          </p>
        ) : null}
      </div>

      {/* لوحةُ الفروع على السحابة، بلا فرعٍ مسمّى: كلُّ فروعٍ بسطرٍ لها. */}

      {failed !== undefined ? (
        <div role="alert" className="rounded-md bg-surface-raised p-4 text-fg">
          {t('admin.reports.loadFailed')}
        </div>
      ) : !rangeValid ? null : sales.isPending ||
        vat.isPending ||
        tenders.isPending ||
        adjustments.isPending ? (
        <p className="text-fg-muted">{t('admin.reports.loading')}</p>
      ) : (
        <>
          {/* لوحةُ المدى: المجاميعُ ومتوسطُ الطلب. */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label={t('admin.reports.sales')}
              value={money(sales.data!.totals.totalMinor)}
            />
            <StatCard
              label={t('admin.reports.orders')}
              value={String(sales.data!.totals.orderCount)}
            />
            <StatCard
              label={t('admin.reports.averageOrder')}
              value={
                sales.data!.totals.orderCount > 0
                  ? money(
                      Math.round(
                        sales.data!.totals.totalMinor /
                          sales.data!.totals.orderCount,
                      ),
                    )
                  : money(0)
              }
            />
            <StatCard
              label={t('admin.reports.net')}
              value={money(sales.data!.totals.netMinor)}
            />
          </div>

          {/* المبيعاتُ حسب الساعة. */}
          <ReportBlock title={t('admin.reports.byHour')}>
            <ReportTable
              head={[
                t('admin.reports.hour'),
                t('admin.reports.orders'),
                t('admin.reports.sales'),
              ]}
              rows={sales.data!.byHour.map((row) => [
                row.hour,
                String(row.orderCount),
                money(row.totalMinor),
              ])}
              emptyKey="admin.reports.noRows"
            />
          </ReportBlock>

          {/* المبيعاتُ حسب الصنفِ والفئةِ والموظف. */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <ReportBlock title={t('admin.reports.byItem')}>
              <ReportTable
                head={[
                  t('admin.reports.item'),
                  t('admin.reports.quantity'),
                  t('admin.reports.sales'),
                ]}
                rows={sales.data!.byItem.map((row) => [
                  row.name,
                  String(row.quantity),
                  money(row.totalMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
            </ReportBlock>
            <ReportBlock title={t('admin.reports.byCategory')}>
              <ReportTable
                head={[
                  t('admin.reports.category'),
                  t('admin.reports.quantity'),
                  t('admin.reports.sales'),
                ]}
                rows={sales.data!.byCategory.map((row) => [
                  row.name,
                  String(row.quantity),
                  money(row.totalMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
            </ReportBlock>
            <ReportBlock title={t('admin.reports.byUser')}>
              <ReportTable
                head={[
                  t('admin.reports.user'),
                  t('admin.reports.orders'),
                  t('admin.reports.sales'),
                ]}
                rows={sales.data!.byUser.map((row) => [
                  row.name,
                  String(row.orderCount),
                  money(row.totalMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
            </ReportBlock>
          </div>

          {/* ملخصُ الضريبةِ وطرقُ الدفع، وزرَّا تصديرهما. */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <ReportBlock title={t('admin.reports.vat')}>
              <ReportTable
                head={[
                  t('admin.reports.rate'),
                  t('admin.reports.net'),
                  t('admin.reports.tax'),
                ]}
                rows={vat.data!.taxByRate.map((row) => [
                  `${(row.taxRateBp / 100).toFixed(2)}%`,
                  money(row.netMinor),
                  money(row.taxMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void download('vat')}
                data-testid="csv-vat"
              >
                {t('admin.reports.downloadCsv')}
              </Button>
            </ReportBlock>
            <ReportBlock title={t('admin.reports.tenders')}>
              <ReportTable
                head={[
                  t('admin.reports.kind'),
                  t('admin.reports.paid'),
                  t('admin.reports.refunded'),
                  t('admin.reports.collected'),
                ]}
                rows={tenders.data!.byKind.map((row) => [
                  t(`admin.reports.kind_${row.kind}`),
                  money(row.paidMinor),
                  money(row.refundedMinor),
                  money(row.collectedMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
              {tenders.data!.unnamedRefundedMinor > 0 ? (
                <p className="text-sm text-fg-muted">
                  {t('admin.reports.unnamedRefunds', {
                    amount: money(tenders.data!.unnamedRefundedMinor),
                  })}
                </p>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void download('tenders')}
                data-testid="csv-tenders"
              >
                {t('admin.reports.downloadCsv')}
              </Button>
            </ReportBlock>
          </div>

          {/* الخصوماتُ والإلغاءاتُ والاسترجاعاتُ مفصّلين، وCSVُ المبيعات. */}
          <ReportBlock title={t('admin.reports.adjustments')}>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
              <ReportTable
                head={[
                  t('admin.reports.invoice'),
                  t('admin.reports.by'),
                  t('admin.reports.discount'),
                ]}
                rows={adjustments.data!.discounts.rows.map((row) => [
                  row.invoiceNumber ?? '—',
                  row.createdByName ?? '—',
                  money(row.discountMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
              <ReportTable
                head={[
                  t('admin.reports.invoice'),
                  t('admin.reports.reason'),
                  t('admin.reports.refunded'),
                ]}
                rows={adjustments.data!.voids.rows.map((row) => [
                  row.invoiceNumber ?? '—',
                  row.voidReason,
                  money(row.refundedMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
              <ReportTable
                head={[
                  t('admin.reports.invoice'),
                  t('admin.reports.approver'),
                  t('admin.reports.refunded'),
                ]}
                rows={adjustments.data!.refunds.rows.map((row) => [
                  row.invoiceNumber ?? '—',
                  row.approverName ?? '—',
                  money(row.amountMinor),
                ])}
                emptyKey="admin.reports.noRows"
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void download('adjustments')}
              data-testid="csv-adjustments"
            >
              {t('admin.reports.downloadCsv')}
            </Button>
          </ReportBlock>

          <ReportBlock title={t('admin.reports.salesByDay')}>
            <ReportTable
              head={[
                t('admin.reports.day'),
                t('admin.reports.orders'),
                t('admin.reports.sales'),
              ]}
              rows={sales.data!.byDay.map((row) => [
                row.day,
                String(row.orderCount),
                money(row.totalMinor),
              ])}
              emptyKey="admin.reports.noRows"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void download('sales')}
              data-testid="csv-sales"
            >
              {t('admin.reports.downloadCsv')}
            </Button>
          </ReportBlock>
        </>
      )}
    </section>
  );
}

/** لوحةُ الفروع (M4-8): سطرُ كل فرعٍ بأرقامِ نافذته، وحالُ وصله، وآخرُ مزامنة،
 * ومجموعٌ يجمعها، وتصديرُها CSV — كما تقاريرُ الأربع. */
function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
      <span className="text-sm text-fg-muted">{label}</span>
      <span className="text-xl font-semibold text-fg">{value}</span>
    </div>
  );
}

/** كتلةُ تقريرٍ: عنوانٌ ومحتوى وتصديرٌ إن وجد. */
function ReportBlock({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface-raised p-4">
      <h2 className="text-lg font-semibold text-fg">{title}</h2>
      {children}
    </div>
  );
}

/** جدولُ قراءةٍ فقط: رأسٌ وصفوفٌ نصيةٌ، وما لا صفوفَ يقول بلا صفوف. */
function ReportTable({
  head,
  rows,
  emptyKey,
}: {
  head: [string, ...string[]];
  rows: string[][];
  emptyKey: string;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) {
    return <p className="text-sm text-fg-muted">{t(emptyKey)}</p>;
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-fg-muted">
          {head.map((cell) => (
            <th
              key={cell}
              scope="col"
              className="border-b border-border p-2 text-start font-medium"
            >
              {cell}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="text-fg">
            {row.map((cell, cellIndex) => (
              <td key={cellIndex} className="border-b border-border-subtle p-2">
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
