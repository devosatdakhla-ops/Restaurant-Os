import { type MenuDto, menuSchema } from '@ros/shared/schemas/catalog';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { fetchJson } from '../../app/api-client.js';
import { ApiError } from '../../app/api-error.js';

/**
 * منيوُ الكاشير (M2-13): طلبٌ واحد يفتح الأرضية — الفئات بترتيبها، والأصناف
 * النشطة تحت فئاتٍ نشطة بمعدلاتها، وقرارُ التوصيل معها. هو مصدرُ لقطة
 * المعاينة، فنجاحُه شرطُ رسم الشاشة.
 */
export function useMenu(): UseQueryResult<MenuDto, ApiError> {
  return useQuery({
    queryKey: ['menu'] as const,
    queryFn: () => fetchJson('/api/v1/menu', menuSchema),
    // الأرضية تعمل من هذا الجواب: بقاءُه أطول من صفحات الإدارة، وتغييرُ
    // المنيو في الإدارة يُبطل الكاش المشترك (CATALOG_CACHE_KEY) أو يلمس
    // هذا المفتاح عبر إبطال القائمة في الخدمة ذاتها.
    staleTime: 60_000,
  });
}
