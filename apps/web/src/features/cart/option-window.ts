import type { MenuItemDto } from '@ros/shared/schemas/catalog';

import type { CartState } from './cart-store.js';

/**
 * بناءُ سطرٍ من نافذة الخيارات (M2-14): كلُّ سؤالٍ إلزاميٌّ يجب أن يُكتمل،
 * وحدودُ كل مجموعة تُحترم — ثم يتحقق المحركُ ثانيةً في المعاينة (المخطط
 * نفسه في `quote`) فحزامان على الخصر.
 *
 * الافتراضيُّ يسكن الحالة ابتداءً كما يحمله المنيو: سؤالٌ بلا اختيارٍ
 * وكاتبٍ افتراضي يطلب نقراً لا يلزم — فالشائع يبقى نقرةً واحدة.
 */

export interface OptionQuestionState {
  group: MenuItemDto['modifierGroups'][number];
  selected: string[];
}

/** هل يجوز إرسالُ النافذة؟ كلُّ سؤالٍ إلزامي مكتملٌ وكلُّ حدٍّ محترم. */
export function canSubmitOptionState(
  questions: OptionQuestionState[],
): SubmitGate {
  for (const question of questions) {
    const { group, selected } = question;
    if (selected.length < group.minSelections) {
      return { ok: false, reasonKey: 'pos.options.missingRequired' };
    }
    if (group.maxSelections !== null && selected.length > group.maxSelections) {
      return { ok: false, reasonKey: 'pos.options.overMax' };
    }
  }
  return { ok: true };
}

/** حالةُ النافذة الابتدائية: فارغةٌ والإلزاميُّ يُلزم قبل المتابعة. */
export function initialOptionSelections(
  item: MenuItemDto,
): OptionQuestionState[] {
  return item.modifierGroups.map((group) => ({ group, selected: [] }));
}

/** حالةُ النافذة من سطرٍ موجودٍ في السلة: تعديلُ خياراته لا إنشاءُ جديد. */
export function optionStateFromLine(
  item: MenuItemDto,
  line: { modifierOptionIds: string[] },
): OptionQuestionState[] {
  return item.modifierGroups.map((group) => ({
    group,
    selected: group.options
      .map((option) => option.id)
      .filter((optionId) => line.modifierOptionIds.includes(optionId)),
  }));
}

/** يبدّل اختيارَ خيارٍ في مجموعةٍ بحدودها: ما فوق السقف لا يُقبل. */
export function toggleOptionIn(
  questions: OptionQuestionState[],
  groupId: string,
  optionId: string,
): OptionQuestionState[] {
  return questions.map((question) => {
    if (question.group.id !== groupId) {
      return question;
    }
    const selected = question.selected.includes(optionId)
      ? question.selected.filter((id) => id !== optionId)
      : [...question.selected, optionId];
    const max = question.group.maxSelections;
    // السقف يحرس الاختيار لا يرفضه صمتاً: ما فاق الحدَّ يُرفض بالأقدم.
    if (max !== null && selected.length > max) {
      return question;
    }
    return { ...question, selected };
  });
}

/** حالةُ النافذة إلى سطرِ سلةٍ جاهزٍ للإرسال. */
export function optionStateToLine(
  item: MenuItemDto,
  questions: OptionQuestionState[],
  quantity: number,
): CartState['lines'][number] {
  return {
    itemId: item.id,
    quantity,
    modifierOptionIds: questions.flatMap((question) => question.selected),
    comboChoices: [],
  };
}

/** حالةُ بناء الوجبة: اختيارٌ واحد لكل مجموعةٍ من بدائلها. */
export interface ComboBuilderState {
  group: MenuItemDto['comboGroups'][number];
  chosenItemId: string | null;
}

export function initialComboSelections(item: MenuItemDto): ComboBuilderState[] {
  return item.comboGroups.map((group) => ({
    group,
    chosenItemId: group.defaultItemId,
  }));
}

export type SubmitGate =
  { ok: true; reasonKey?: undefined } | { ok: false; reasonKey: string };

/** هل اكتمل بناءُ الوجبة؟ كلُّ مجموعةٍ إلزاميةٍ تختار بديلاً. */
export function canSubmitComboState(steps: ComboBuilderState[]): SubmitGate {
  for (const step of steps) {
    if (step.chosenItemId === null && step.group.minSelections > 0) {
      return { ok: false, reasonKey: 'pos.options.comboMissing' };
    }
    if (step.chosenItemId === null && step.group.choices.length > 0) {
      return { ok: false, reasonKey: 'pos.options.comboMissing' };
    }
  }
  return { ok: true };
}

export function chooseComboIn(
  steps: ComboBuilderState[],
  groupId: string,
  itemId: string | null,
): ComboBuilderState[] {
  return steps.map((step) =>
    step.group.id === groupId ? { ...step, chosenItemId: itemId } : step,
  );
}

/** حالةُ بناء الوجبة إلى سطرِ سلة بخياراته المختارة. */
export function comboStateToLine(
  item: MenuItemDto,
  steps: ComboBuilderState[],
  quantity: number,
): CartState['lines'][number] {
  return {
    itemId: item.id,
    quantity,
    modifierOptionIds: [],
    comboChoices: steps
      .filter((step) => step.chosenItemId !== null)
      .map((step) => ({
        comboGroupId: step.group.id,
        itemId: step.chosenItemId as string,
      })),
  };
}
