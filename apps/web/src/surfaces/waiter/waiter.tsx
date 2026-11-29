import { useEffect, useState } from 'react';

import {
  closeTable,
  type FloorResponse,
  getFloor,
  openTable,
} from '../../features/floor/floor-data.js';

export function Waiter() {
  const [floor, setFloor] = useState<FloorResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setFloor(await getFloor());
      setError(null);
    } catch {
      setError('تعذر تحميل الصالة');
    }
  };

  useEffect(() => {
    let active = true;
    void getFloor()
      .then((value) => {
        if (active) setFloor(value);
      })
      .catch(() => {
        if (active) setError('تعذر تحميل الصالة');
      });
    return () => {
      active = false;
    };
  }, []);

  const run = async (tableId: string, open: boolean) => {
    try {
      if (open) {
        await openTable(tableId);
      } else {
        await closeTable(tableId);
      }
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'تعذر تحديث الطاولة');
    }
  };

  return (
    <main className="min-h-dvh bg-surface-sunken p-6 text-fg" dir="rtl">
      <h1 className="text-2xl font-bold">الصالة والطاولات</h1>
      {error !== null ? (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {floor?.tables.map((table) => (
          <article key={table.id} className="rounded-lg bg-surface-raised p-4">
            <div className="text-lg font-bold">طاولة {table.number}</div>
            <div className="mt-1 text-sm text-fg-muted">
              {table.seats} مقاعد ·{' '}
              {table.state === 'occupied'
                ? 'مشغولة'
                : table.state === 'available'
                  ? 'متاحة'
                  : table.state}
            </div>
            {table.state === 'available' ? (
              <button
                className="mt-3 rounded bg-primary px-3 py-2 text-white"
                onClick={() => void run(table.id, true)}
              >
                فتح الطاولة
              </button>
            ) : table.state === 'occupied' ? (
              <button
                className="mt-3 rounded border border-border px-3 py-2"
                onClick={() => void run(table.id, false)}
              >
                إغلاق الطاولة
              </button>
            ) : null}
          </article>
        ))}
      </div>
    </main>
  );
}
