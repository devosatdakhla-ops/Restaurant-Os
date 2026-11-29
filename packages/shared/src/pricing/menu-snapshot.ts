import { minor } from '../money.js';
import type { MenuDto } from '../schemas/catalog.js';
import type { CatalogSnapshot } from './snapshot.js';

/**
 * لقطةُ الكاشير من جواب المنيو (M2-13، §5.9): الخادم يبني لقطةً من الصفوف
 * ويسعّر بها، والواجهة تبني لقطةً من جواب `GET /menu` — والدالةُ واحدة
 * في الحزمة المشتركة، فمعاينةُ الكاشير تطابق `quote` لأنها تمرّ على
 * المحرك نفسه بالمادة نفسها.
 *
 * معدلُ الصنف ومعدلُ التوصيل يسافران في الجواب نفسه (قرار §9.13)، وغيابُ
 * قرار التوصيل يصل اللقطة كما هو — فيرفض المحركُ توصيلاً بلا قرار فرع.
 * أسئلةُ الصنف (بحدودها وخياراتها) وبدائل الوجبة (بافتراضيها) تُبنى كما
 * جاءت من المنيو — فهي ما يختار منها الكاشير في نافذة الخيارات (M2-14).
 */
export function snapshotFromMenu(menu: MenuDto): CatalogSnapshot {
  return {
    items: menu.items.map((item) => ({
      itemId: item.id,
      name: item.name,
      type: item.type,
      price: minor(item.price),
      taxRateId: item.taxRateId,
      taxRateBp: item.taxRateBp,
      stationId: item.stationId,
      prepSeconds: item.prepSeconds,
      isAvailable: item.isAvailable,
      modifierGroups: item.modifierGroups.map((group) => ({
        modifierGroupId: group.id,
        name: group.name,
        minSelections: group.minSelections,
        maxSelections: group.maxSelections,
        options: group.options.map((option) => ({
          optionId: option.id,
          name: option.name,
          priceDelta: minor(option.priceDelta),
          stationId: option.stationId,
          isAvailable: option.isAvailable,
        })),
      })),
      comboGroups: item.comboGroups.map((group) => ({
        comboGroupId: group.id,
        name: group.name,
        choices: group.choices.map((choice) => ({
          itemId: choice.itemId,
          name: choice.name,
          priceDelta: minor(choice.priceDelta),
          stationId: choice.stationId,
          isAvailable: choice.isAvailable,
        })),
        defaultItemId: group.defaultItemId,
      })),
    })),
    deliveryFeeName: menu.deliveryFeeName,
    deliveryTaxRateId: menu.deliveryTaxRateId,
    deliveryTaxRateBp: menu.deliveryTaxRateBp,
  };
}
