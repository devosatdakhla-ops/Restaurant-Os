import { z } from 'zod';

import { fetchJson } from '../../app/api-client.js';

export const floorResponseSchema = z.object({
  zones: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      sort: z.number(),
      isActive: z.boolean(),
    }),
  ),
  tables: z.array(
    z.object({
      id: z.string().uuid(),
      zoneId: z.string().uuid(),
      number: z.string(),
      seats: z.number(),
      state: z.enum(['available', 'occupied', 'reserved', 'unavailable']),
    }),
  ),
});

export type FloorResponse = z.infer<typeof floorResponseSchema>;

export async function getFloor(): Promise<FloorResponse> {
  return fetchJson('/api/v1/floor', floorResponseSchema);
}

export async function openTable(tableId: string): Promise<unknown> {
  const response = await fetch('/api/v1/floor/tables/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ tableId }),
  });
  if (!response.ok) throw new Error('تعذر فتح الطاولة');
  return response.json();
}

export async function closeTable(tableId: string): Promise<unknown> {
  const response = await fetch(`/api/v1/floor/tables/${tableId}/close`, {
    method: 'POST',
    credentials: 'include',
  });
  if (!response.ok) throw new Error('تعذر إغلاق الطاولة');
  return response.json();
}
