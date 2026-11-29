import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import type { AuditLogsQuery } from '@ros/shared/schemas/reports';
import { Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  branchDayToday,
  isRangeValid,
  useAuditLogs,
} from '../../../features/reports/reports-data.js';
import { useUsers } from '../../../features/users/users-data.js';

/**
 * سجلُّ الحركات (M3-8): قائمةٌ تُصفّى بالتاريخِ والمستخدمِ والإجراءِ
 * وحدِّ العدد، وكلُّ سطرٍ يفتح تفصيلَه — السببُ والموافِقُ والفرقُ
 * قبلَ وبعد. قراءةٌ لا تعديل: لا زرَّ حذفٍ ولا زرَّ تعديلٍ هنا، فالدفترُ
 * يُكتب مرةً واحدةً في الخادم ولا يُمَس.
 */
export function AuditPage() {
  const { t } = useTranslation();
  const [from, setFrom] = useState(branchDayToday());
  const [to, setTo] = useState(branchDayToday());
  const [userId, setUserId] = useState('');
  const [action, setAction] = useState('');
  const [limit, setLimit] = useState<'20' | '50' | '100' | '200'>('50');

  const people = useUsers();
  const rangeValid = isRangeValid(from, to);

  const query: AuditLogsQuery = {
    ...(rangeValid ? { from, to } : {}),
    ...(userId === '' ? {} : { userId }),
    ...(action === '' ? {} : { action }),
    // حدُّ السؤالِ رقمٌ كما يجيبه الخادم بعد تحويلِ المخطط.
    limit: Number(limit),
  };
  const logs = useAuditLogs(query);

  const actionKeys = Object.values(AUDIT_ACTIONS) as readonly string[];

  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-2xl font-bold text-fg">{t('admin.audit.title')}</h1>

      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-surface-raised p-4">
        <Input
          label={t('admin.audit.from')}
          type="date"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          className="w-44"
        />
        <Input
          label={t('admin.audit.to')}
          type="date"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          className="w-44"
        />
        <label className="flex flex-col gap-1 text-sm text-fg">
          {t('admin.audit.user')}
          <select
            aria-label={t('admin.audit.user')}
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            className="h-11 w-52 rounded-md border border-border bg-surface px-3 text-base text-fg"
          >
            <option value="">{t('admin.audit.allUsers')}</option>
            {(people.data ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-fg">
          {t('admin.audit.action')}
          <select
            aria-label={t('admin.audit.action')}
            value={action}
            onChange={(event) => setAction(event.target.value)}
            className="h-11 w-52 rounded-md border border-border bg-surface px-3 text-base text-fg"
          >
            <option value="">{t('admin.audit.allActions')}</option>
            {actionKeys.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-fg">
          {t('admin.audit.limit')}
          <select
            aria-label={t('admin.audit.limit')}
            value={limit}
            onChange={(event) =>
              setLimit(event.target.value as '20' | '50' | '100' | '200')
            }
            className="h-11 w-32 rounded-md border border-border bg-surface px-3 text-base text-fg"
          >
            {(['20', '50', '100', '200'] as const).map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
          </select>
        </label>
      </div>

      {people.isError ? null : null}
      {!rangeValid ? (
        <p className="text-sm text-danger">{t('admin.audit.rangeInvalid')}</p>
      ) : logs.isError ? (
        <div role="alert" className="rounded-md bg-surface-raised p-4 text-fg">
          {t('admin.audit.loadFailed')}
        </div>
      ) : logs.isPending ? (
        <p className="text-fg-muted">{t('admin.audit.loading')}</p>
      ) : logs.data.length === 0 ? (
        <p className="text-fg-muted">{t('admin.audit.noRows')}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="audit-list">
          {logs.data.map((row) => (
            <li key={row.id} className="rounded-lg bg-surface-raised p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className="font-mono text-xs text-fg-muted">
                  {new Date(row.createdAt).toLocaleString()}
                </span>
                <span className="rounded bg-surface-sunken px-2 py-0.5 font-mono text-xs text-fg">
                  {row.action}
                </span>
                <span className="text-fg">
                  {row.actorName ?? t('admin.audit.unknownActor')}
                </span>
                {row.approverName !== null ? (
                  <span className="text-fg-muted">
                    {t('admin.audit.approver', { name: row.approverName })}
                  </span>
                ) : null}
                {row.entityType !== null ? (
                  <span className="text-fg-muted">
                    {t('admin.audit.entity', { kind: row.entityType })}
                  </span>
                ) : null}
              </div>
              {row.reason !== null ? (
                <p className="mt-2 text-sm text-fg">
                  {t('admin.audit.reason', { reason: row.reason })}
                </p>
              ) : null}
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-fg-muted">
                  {t('admin.audit.details')}
                </summary>
                <pre
                  data-testid={`audit-diff-${row.id}`}
                  className="mt-2 overflow-x-auto rounded bg-surface-sunken p-3 text-xs text-fg"
                  dir="ltr"
                >
                  {JSON.stringify(row.diff, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
