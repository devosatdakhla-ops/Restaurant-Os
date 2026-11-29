import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import type { MenuItemDto } from '@ros/shared/schemas/catalog';
import { Button } from '@ros/ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  canSubmitComboState,
  canSubmitOptionState,
  chooseComboIn,
  type ComboBuilderState,
  comboStateToLine,
  initialComboSelections,
  initialOptionSelections,
  type OptionQuestionState,
  optionStateFromLine,
  optionStateToLine,
  toggleOptionIn,
} from '../../features/cart/option-window.js';

/**
 * نافذةُ الخيارات والوجبة (M2-14): صنفٌ يحمل أسئلةً يفتحها النقرُ بدل
 * أن يُدخل السلة مباشرة — الإلزاميُّ يُكمل قبل المتابعة، والحدودُ تحرس
 * الاختيار، وسعرُ الترقية ظاهرٌ على كل بديل، والبناءُ خطوةً خطوة.
 * زرُّ «أضف» يُدخل السطر في المكان الذي فتحت منه النافذة (إضافةٌ جديدة
 * أو تعديلُ سطرٍ قائم).
 */
export interface OptionWindowProps {
  item: MenuItemDto;
  /** سطرٌ قائمٌ يُعدَّل (بنفس عددِه)، أو undefined لإضافةٍ جديدة. */
  editingLine?: {
    itemId: string;
    quantity: number;
    modifierOptionIds: string[];
    comboChoices: Array<{ comboGroupId: string; itemId: string }>;
  };
  onDone: (line: {
    itemId: string;
    quantity: number;
    modifierOptionIds: string[];
    comboChoices: Array<{ comboGroupId: string; itemId: string }>;
  }) => void;
  onCancel: () => void;
}

export function OptionWindow({
  item,
  editingLine,
  onDone,
  onCancel,
}: OptionWindowProps) {
  const { t } = useTranslation();
  const [quantity, setQuantity] = useState(editingLine?.quantity ?? 1);
  const [questions, setQuestions] = useState<OptionQuestionState[]>(() =>
    editingLine === undefined
      ? initialOptionSelections(item)
      : optionStateFromLine(item, editingLine),
  );
  const [comboSteps, setComboSteps] = useState<ComboBuilderState[]>(() =>
    editingLine === undefined
      ? initialComboSelections(item)
      : comboStateFromLine(item, editingLine),
  );

  const optionGate = useMemo(
    () => canSubmitOptionState(questions),
    [questions],
  );
  const comboGate = useMemo(
    () => canSubmitComboState(comboSteps),
    [comboSteps],
  );
  const gate =
    optionGate.ok && comboGate.ok
      ? { ok: true, reasonKey: null }
      : optionGate.ok
        ? { ok: false, reasonKey: comboGate.reasonKey }
        : { ok: false, reasonKey: optionGate.reasonKey };

  const submit = (): void => {
    if (!gate.ok) {
      return;
    }
    // السطران لا يجتمعان: صنفٌ بأسئلةٍ لا وجبةٌ بأسئلتها — حسب نوعه.
    const line =
      item.comboGroups.length > 0
        ? comboStateToLine(item, comboSteps, quantity)
        : optionStateToLine(item, questions, quantity);
    onDone(line);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('pos.options.window', { name: item.name.ar })}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="flex max-h-[85dvh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-lg bg-surface p-4">
        <div className="flex items-center justify-between">
          <p className="text-lg font-semibold text-fg">{item.name.ar}</p>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t('pos.options.cancel')}
          </Button>
        </div>

        {questions.map((question) => (
          <fieldset key={question.group.id} className="flex flex-col gap-2">
            <legend className="text-sm font-semibold text-fg-muted">
              {question.group.name.ar}
              {question.group.minSelections > 0 ? (
                <span className="text-danger">
                  {' '}
                  ({t('pos.options.required')})
                </span>
              ) : null}
            </legend>
            <div className="flex flex-wrap gap-2">
              {question.group.options.map((option) => {
                const checked = question.selected.includes(option.id);
                const delta =
                  option.priceDelta === 0
                    ? ''
                    : ` (${option.priceDelta > 0 ? '+' : ''}${formatMoney(minor(option.priceDelta), 'fr')})`;
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={!option.isAvailable}
                    aria-pressed={checked}
                    onClick={() =>
                      setQuestions((state) =>
                        toggleOptionIn(state, question.group.id, option.id),
                      )
                    }
                    className={`rounded border px-3 py-2 text-sm ${
                      checked
                        ? 'border-fg bg-fg-muted/20 font-semibold text-fg'
                        : 'border-border text-fg'
                    } ${option.isAvailable ? '' : 'opacity-50'}`}
                  >
                    {option.name.ar}
                    {delta}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        {comboSteps.map((step) => (
          <fieldset key={step.group.id} className="flex flex-col gap-2">
            <legend className="text-sm font-semibold text-fg-muted">
              {step.group.name.ar}
              <span className="text-danger">
                {' '}
                ({t('pos.options.required')})
              </span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {step.group.choices.map((choice) => {
                const checked = step.chosenItemId === choice.itemId;
                const delta =
                  choice.priceDelta === 0
                    ? ''
                    : ` (+${formatMoney(minor(choice.priceDelta), 'fr')})`;
                return (
                  <button
                    key={choice.itemId}
                    type="button"
                    disabled={!choice.isAvailable}
                    aria-pressed={checked}
                    onClick={() =>
                      setComboSteps((state) =>
                        chooseComboIn(state, step.group.id, choice.itemId),
                      )
                    }
                    className={`rounded border px-3 py-2 text-sm ${
                      checked
                        ? 'border-fg bg-fg-muted/20 font-semibold text-fg'
                        : 'border-border text-fg'
                    } ${choice.isAvailable ? '' : 'opacity-50'}`}
                  >
                    {choice.name.ar}
                    {delta}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        {!gate.ok ? (
          <p role="alert" className="text-sm text-danger">
            {t(gate.reasonKey)}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t('pos.cart.decrease', { name: item.name.ar })}
              className="h-9 w-9 rounded border border-border text-fg"
              onClick={() => setQuantity((value) => Math.max(1, value - 1))}
            >
              −
            </button>
            <span className="w-8 text-center text-fg">{quantity}</span>
            <button
              type="button"
              aria-label={t('pos.cart.increase', { name: item.name.ar })}
              className="h-9 w-9 rounded border border-border text-fg"
              onClick={() => setQuantity((value) => Math.min(999, value + 1))}
            >
              +
            </button>
          </div>
          <Button disabled={!gate.ok} onClick={submit}>
            {t('pos.options.add')}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** حالةُ النافذة من سطرِ وجبةٍ موجودٍ في السلة. */
function comboStateFromLine(
  item: MenuItemDto,
  line: { comboChoices: Array<{ comboGroupId: string; itemId: string }> },
): ComboBuilderState[] {
  return item.comboGroups.map((group) => ({
    group,
    chosenItemId:
      line.comboChoices.find((choice) => choice.comboGroupId === group.id)
        ?.itemId ?? null,
  }));
}
