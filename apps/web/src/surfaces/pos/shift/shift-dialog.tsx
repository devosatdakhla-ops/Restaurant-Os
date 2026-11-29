import type { MenuDto } from '@ros/shared/schemas/catalog';
import { Button, Input } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatMinor } from '../../../features/cart/use-cart.js';
import { parseDirham } from '../../../features/catalog/dirham.js';
import { describeShiftErrorKey } from '../../../features/shifts/shift-errors.js';
import {
  type ShiftDto,
  useCashMovement,
  useCloseShift,
  useCurrentShift,
  useDrawerOpen,
  useForceClose,
  useOpenShift,
  usePrintX,
  useXReport,
} from '../../../features/shifts/shifts-data.js';

/**
 * نافذةُ الوردية على شاشة الكاشير (M3-6): بلا ورديةٍ تفتح بمبلغها الافتتاحي،
 * وورديةً مفتوحةً تعرض تقريرَ X الحيَّ وتحته الأفعالُ كلها — حركةُ نقدٍ
 * وفتحُ الدرج بسببٍ وموافقة، والإغلاقُ بجردٍ لكل طريقةٍ والفرقُ ظاهرٌ
 * قبل التأكيد، والموافقةُ تُطلب حين يتجاوز الفرقُ حدَّ الفرع، والإغلاقُ
 * القسريُّ بسببٍ وموافقة. والطباعةُ مهمةٌ في الطابور لا حرفٌ على الشاشة.
 */
export interface ShiftDialogProps {
  menu: MenuDto | undefined;
  onClose: () => void;
}

type Panel = 'main' | 'close' | 'cash' | 'drawer' | 'force' | 'done';

export function ShiftDialog({ menu, onClose }: ShiftDialogProps) {
  const { t } = useTranslation();
  const shift = useCurrentShift().data ?? null;
  const report = useXReport(shift?.id ?? null).data ?? null;

  const [panel, setPanel] = useState<Panel>('main');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [doneText, setDoneText] = useState<string | null>(null);

  const clearError = (): void => setErrorKey(null);
  const fail = (error: unknown): void =>
    setErrorKey(t(describeShiftErrorKey(error)));

  const back = (): void => {
    clearError();
    setPanel('main');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('shift.title')}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-lg bg-surface p-5">
        <div className="flex items-center justify-between">
          <p className="text-lg font-semibold text-fg">{t('shift.title')}</p>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('pos.options.cancel')}
          </Button>
        </div>

        {errorKey !== null ? (
          <p role="alert" className="text-sm text-danger">
            {errorKey}
          </p>
        ) : null}

        {panel === 'done' && doneText !== null ? (
          <p
            className="text-base font-semibold text-fg"
            data-testid="shift-done"
          >
            {doneText}
          </p>
        ) : shift === null ? (
          <OpenForm
            onDone={() => {
              setPanel('main');
            }}
            onFail={fail}
            clearError={clearError}
          />
        ) : panel === 'main' ? (
          <MainPanel shift={shift} />
        ) : panel === 'close' ? (
          <CloseForm
            shift={shift}
            varianceLimitMinor={menu?.cashVarianceLimitMinor ?? 5000}
            expectedCashMinor={report?.expectedCashMinor ?? null}
            onDone={(result) => {
              setDoneText(
                t('shift.closedDone', {
                  variance:
                    result.report.varianceMinor === null
                      ? ''
                      : formatMinor(result.report.varianceMinor),
                }),
              );
              setPanel('done');
            }}
            onFail={fail}
            clearError={clearError}
          />
        ) : panel === 'cash' ? (
          <CashForm
            shiftId={shift.id}
            onDone={(moved) => {
              setDoneText(
                t('shift.movedDone', {
                  amount: formatMinor(moved.amountMinor),
                }),
              );
              setPanel('done');
            }}
            onFail={fail}
            clearError={clearError}
          />
        ) : panel === 'drawer' ? (
          <DrawerForm
            shiftId={shift.id}
            onDone={() => {
              setDoneText(t('shift.drawerDone'));
              setPanel('done');
            }}
            onFail={fail}
            clearError={clearError}
          />
        ) : panel === 'force' ? (
          <ForceForm
            shiftId={shift.id}
            onDone={() => {
              setDoneText(t('shift.forcedDone'));
              setPanel('done');
            }}
            onFail={fail}
            clearError={clearError}
          />
        ) : null}

        {panel === 'main' && shift !== null ? (
          <MainActions
            shift={shift}
            onPanel={setPanel}
            clearError={clearError}
          />
        ) : null}
        {panel !== 'main' ? (
          <Button variant="secondary" onClick={back}>
            {t('shift.back')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** فتحُ وردية: المبلغُ الافتتاحيُّ بالدرهم، والدرجُ يبدأ به. */
function OpenForm({
  onDone,
  onFail,
  clearError,
}: {
  onDone: () => void;
  onFail: (error: unknown) => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  const open = useOpenShift();
  const [floatText, setFloatText] = useState('');

  // parseDirham يجيب السنتيم نفسها: «200» تصير 20000 بلا تحويلٍ ثانٍ.
  const floatMinor = parseDirham(floatText) ?? null;
  const canOpen = floatMinor !== null && !open.isPending;

  return (
    <div className="flex flex-col gap-3" data-testid="shift-open-form">
      <Input
        label={t('shift.floatLabel')}
        value={floatText}
        onChange={(event) => {
          clearError();
          setFloatText(event.target.value);
        }}
      />
      <Button
        size="lg"
        disabled={!canOpen}
        loading={open.isPending}
        onClick={() => {
          open.mutate(floatMinor ?? 0, {
            onSuccess: onDone,
            onError: onFail,
          });
        }}
      >
        {t('shift.openButton')}
      </Button>
    </div>
  );
}

/** ملخصُ الوردية المفتوحة من تقرير X الحي: المبيعاتُ والدرجُ كما يقولهما الخادم. */
function MainPanel({ shift }: { shift: ShiftDto }) {
  const { t } = useTranslation();
  const report = useXReport(shift.id).data ?? null;
  const printX = usePrintX();
  const [printError, setPrintError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2" data-testid="shift-main-panel">
      <p className="text-sm text-fg-muted">
        {t('shift.openedInfo', {
          name: shift.openedByName ?? '',
          time: new Date(shift.openedAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })}
      </p>
      {report === null ? (
        <p className="text-sm text-fg-muted">{t('shift.reportLoading')}</p>
      ) : (
        <dl
          className="flex flex-col gap-1 rounded border border-border p-3 text-sm"
          data-testid="shift-x-report"
        >
          <Row
            label={t('shift.xTotal')}
            value={formatMinor(report.totalMinor)}
          />
          <Row label={t('shift.xOrders')} value={String(report.orderCount)} />
          <Row
            label={t('shift.xExpectedCash')}
            value={formatMinor(report.expectedCashMinor)}
            strong
          />
        </dl>
      )}
      {printError !== null ? (
        <p role="alert" className="text-sm text-danger">
          {printError}
        </p>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        loading={printX.isPending}
        onClick={() => {
          printX.mutate(shift.id, {
            onSuccess: () => setPrintError(null),
            onError: () => setPrintError(t('shift.printQueuedError')),
          });
        }}
      >
        {t('shift.printX')}
      </Button>
    </div>
  );
}

/** أفعالُ الوردية المفتوحة: كلُّ واحدٍ يفتح لوحته. */
function MainActions({
  shift,
  onPanel,
  clearError,
}: {
  shift: ShiftDto;
  onPanel: (panel: 'close' | 'cash' | 'drawer' | 'force') => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button
        size="sm"
        onClick={() => {
          clearError();
          onPanel('close');
        }}
        data-testid="shift-close-button"
      >
        {t('shift.closeButton')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          clearError();
          onPanel('cash');
        }}
      >
        {t('shift.cashButton')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          clearError();
          onPanel('drawer');
        }}
      >
        {t('shift.drawerButton')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          clearError();
          onPanel('force');
        }}
      >
        {t('shift.forceButton')}
      </Button>
      <span className="hidden">{shift.id}</span>
    </div>
  );
}

/** الإغلاقُ بالجرد: كل طريقةٍ ما عُدَّ منها، والفرقُ ظاهرٌ قبل التأكيد. */
function CloseForm({
  shift,
  varianceLimitMinor,
  expectedCashMinor,
  onDone,
  onFail,
  clearError,
}: {
  shift: ShiftDto;
  varianceLimitMinor: number;
  expectedCashMinor: number | null;
  onDone: (result: { report: { varianceMinor: number | null } }) => void;
  onFail: (error: unknown) => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  const close = useCloseShift();
  const [cashText, setCashText] = useState('');
  const [cardText, setCardText] = useState('');
  const [otherText, setOtherText] = useState('');
  const [approvalPin, setApprovalPin] = useState('');

  // الجردُ بالسنتيم كما يرجعه parseDirham — لا مضاعفةَ تحويل.
  const countedCash = parseDirham(cashText) ?? null;
  const countedCard = parseDirham(cardText) ?? null;
  const countedOther = parseDirham(otherText) ?? null;

  const canCount =
    countedCash !== null && countedCard !== null && countedOther !== null;
  const varianceMinor =
    countedCash === null || expectedCashMinor === null
      ? null
      : countedCash - expectedCashMinor;
  const needsApproval =
    varianceMinor !== null && Math.abs(varianceMinor) > varianceLimitMinor;
  const canSubmit =
    canCount && !close.isPending && (!needsApproval || approvalPin.length >= 4);

  return (
    <div className="flex flex-col gap-3" data-testid="shift-close-form">
      {expectedCashMinor !== null ? (
        <p className="text-sm text-fg-muted">
          {t('shift.expectedCashInfo', {
            amount: formatMinor(expectedCashMinor),
          })}
        </p>
      ) : null}
      <Input
        label={t('shift.countCash')}
        value={cashText}
        inputMode="decimal"
        onChange={(event) => {
          clearError();
          setCashText(event.target.value);
        }}
      />
      <Input
        label={t('shift.countCard')}
        value={cardText}
        inputMode="decimal"
        onChange={(event) => {
          clearError();
          setCardText(event.target.value);
        }}
      />
      <Input
        label={t('shift.countOther')}
        value={otherText}
        inputMode="decimal"
        onChange={(event) => {
          clearError();
          setOtherText(event.target.value);
        }}
      />
      {varianceMinor !== null ? (
        <p
          className={
            needsApproval
              ? 'text-base font-semibold text-danger'
              : 'text-base font-semibold text-fg'
          }
          data-testid="shift-variance"
        >
          {needsApproval
            ? t('shift.varianceNeedsApproval', {
                amount: formatMinor(varianceMinor),
              })
            : t('shift.varianceInfo', { amount: formatMinor(varianceMinor) })}
        </p>
      ) : null}
      {needsApproval ? (
        <Input
          label={t('shift.approvalPin')}
          type="password"
          inputMode="numeric"
          value={approvalPin}
          onChange={(event) => {
            clearError();
            setApprovalPin(event.target.value.replace(/\D/g, '').slice(0, 8));
          }}
        />
      ) : null}
      <Button
        size="lg"
        disabled={!canSubmit}
        loading={close.isPending}
        onClick={() => {
          close.mutate(
            {
              shiftId: shift.id,
              countedByKind: {
                cash: countedCash ?? 0,
                card: countedCard ?? 0,
                other: countedOther ?? 0,
              },
              ...(needsApproval ? { approvalPin } : {}),
            },
            { onSuccess: onDone, onError: onFail },
          );
        }}
      >
        {t('shift.confirmClose')}
      </Button>
    </div>
  );
}

/** حركةُ نقدٍ: نوعُها ومبلغُها وسببُها وموافقتُها. */
function CashForm({
  shiftId,
  onDone,
  onFail,
  clearError,
}: {
  shiftId: string;
  onDone: (moved: { amountMinor: number }) => void;
  onFail: (error: unknown) => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  const movement = useCashMovement();
  const [kind, setKind] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const [approvalPin, setApprovalPin] = useState('');

  const amountMinor = parseDirham(amountText) ?? null;
  const canSubmit =
    amountMinor !== null &&
    amountMinor > 0 &&
    reason.trim() !== '' &&
    approvalPin.length >= 4 &&
    !movement.isPending;

  return (
    <div className="flex flex-col gap-3" data-testid="shift-cash-form">
      <div className="flex gap-1" role="group" aria-label={t('shift.cashKind')}>
        {(['cash_in', 'cash_out'] as const).map((candidate) => (
          <button
            key={candidate}
            type="button"
            aria-pressed={kind === candidate}
            className={`flex-1 rounded border px-2 py-1 text-sm ${
              kind === candidate
                ? 'border-fg bg-fg-muted/20 font-semibold text-fg'
                : 'border-border text-fg-muted'
            }`}
            onClick={() => {
              clearError();
              setKind(candidate);
            }}
          >
            {t(candidate === 'cash_in' ? 'shift.cashIn' : 'shift.cashOut')}
          </button>
        ))}
      </div>
      <Input
        label={t('shift.amountLabel')}
        value={amountText}
        inputMode="decimal"
        onChange={(event) => {
          clearError();
          setAmountText(event.target.value);
        }}
      />
      <Input
        label={t('shift.reasonLabel')}
        value={reason}
        onChange={(event) => {
          clearError();
          setReason(event.target.value);
        }}
      />
      <Input
        label={t('shift.approvalPin')}
        type="password"
        inputMode="numeric"
        value={approvalPin}
        onChange={(event) => {
          clearError();
          setApprovalPin(event.target.value.replace(/\D/g, '').slice(0, 8));
        }}
      />
      <Button
        size="lg"
        disabled={!canSubmit}
        loading={movement.isPending}
        onClick={() => {
          movement.mutate(
            {
              kind,
              shiftId,
              amountMinor: amountMinor ?? 0,
              reason: reason.trim(),
              approval: { pin: approvalPin },
            },
            { onSuccess: onDone, onError: onFail },
          );
        }}
      >
        {t('shift.confirmCash')}
      </Button>
    </div>
  );
}

/** فتحُ الدرج دون بيع: موافقته سطرُ حركةٍ بمبلغِ صفر. */
function DrawerForm({
  shiftId,
  onDone,
  onFail,
  clearError,
}: {
  shiftId: string;
  onDone: () => void;
  onFail: (error: unknown) => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  const openDrawer = useDrawerOpen();
  const [reason, setReason] = useState('');
  const [approvalPin, setApprovalPin] = useState('');
  const canSubmit = approvalPin.length >= 4 && !openDrawer.isPending;

  return (
    <div className="flex flex-col gap-3" data-testid="shift-drawer-form">
      <Input
        label={t('shift.drawerReason')}
        value={reason}
        onChange={(event) => {
          clearError();
          setReason(event.target.value);
        }}
      />
      <Input
        label={t('shift.approvalPin')}
        type="password"
        inputMode="numeric"
        value={approvalPin}
        onChange={(event) => {
          clearError();
          setApprovalPin(event.target.value.replace(/\D/g, '').slice(0, 8));
        }}
      />
      <Button
        size="lg"
        disabled={!canSubmit}
        loading={openDrawer.isPending}
        onClick={() => {
          openDrawer.mutate(
            {
              shiftId,
              ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
              approval: { pin: approvalPin },
            },
            { onSuccess: onDone, onError: onFail },
          );
        }}
      >
        {t('shift.confirmDrawer')}
      </Button>
    </div>
  );
}

/** الإغلاقُ القسري: سببٌ وموافقة صاحب `shifts.force_close`. */
function ForceForm({
  shiftId,
  onDone,
  onFail,
  clearError,
}: {
  shiftId: string;
  onDone: () => void;
  onFail: (error: unknown) => void;
  clearError: () => void;
}) {
  const { t } = useTranslation();
  const force = useForceClose();
  const [reason, setReason] = useState('');
  const [approvalPin, setApprovalPin] = useState('');
  const canSubmit =
    reason.trim() !== '' && approvalPin.length >= 4 && !force.isPending;

  return (
    <div className="flex flex-col gap-3" data-testid="shift-force-form">
      <Input
        label={t('shift.forceReason')}
        value={reason}
        onChange={(event) => {
          clearError();
          setReason(event.target.value);
        }}
      />
      <Input
        label={t('shift.approvalPin')}
        type="password"
        inputMode="numeric"
        value={approvalPin}
        onChange={(event) => {
          clearError();
          setApprovalPin(event.target.value.replace(/\D/g, '').slice(0, 8));
        }}
      />
      <Button
        size="lg"
        disabled={!canSubmit}
        loading={force.isPending}
        onClick={() => {
          force.mutate(
            { shiftId, reason: reason.trim(), approvalPin },
            { onSuccess: onDone, onError: onFail },
          );
        }}
      >
        {t('shift.confirmForce')}
      </Button>
    </div>
  );
}

/** سطرُ قراءةٍ في الملخص: تسميةٌ وقيمةٌ على الطرفين. */
function Row({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between ${strong ? 'font-semibold text-fg' : 'text-fg-muted'}`}
    >
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
