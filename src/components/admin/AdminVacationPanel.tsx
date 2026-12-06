import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Loader2,
  Palmtree,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { getStoreConfig, type StoreId, type StoreStatus } from '../../types/database';
import {
  extractErrorMessage,
  formatISTDateTime,
  sanitizeSuggestionInput,
} from '../../utils/format';

interface AdminVacationPanelProps {
  adminStore: StoreId;
  storeStatus: StoreStatus;
  onSetVacationMode: (
    enabled: boolean,
    message: string,
    expectedReturnDate: string | null,
  ) => Promise<void>;
}

function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AdminVacationPanel({
  adminStore,
  storeStatus,
  onSetVacationMode,
}: AdminVacationPanelProps) {
  const activeStore = getStoreConfig(adminStore);
  const isVacationActive = Boolean(storeStatus.vacation_mode_enabled);

  const [messageDraft, setMessageDraft] = useState(storeStatus.vacation_message ?? '');
  const [returnDateDraft, setReturnDateDraft] = useState(() =>
    toLocalDateTimeInput(storeStatus.expected_return_date),
  );
  const [confirmAction, setConfirmAction] = useState<'enable' | 'disable' | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setMessageDraft(storeStatus.vacation_message ?? '');
    setReturnDateDraft(toLocalDateTimeInput(storeStatus.expected_return_date));
  }, [storeStatus.vacation_message, storeStatus.expected_return_date, storeStatus.vacation_mode_enabled]);

  const parseDraftReturnIso = (): string | null => {
    if (!returnDateDraft.trim()) return null;
    const parsed = new Date(returnDateDraft);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString();
  };

  const handleConfirmAction = async (enable: boolean) => {
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      const cleanMessage = sanitizeSuggestionInput(messageDraft, 300);
      const returnIso = enable ? parseDraftReturnIso() : null;
      await onSetVacationMode(enable, cleanMessage, returnIso);
      setConfirmAction(null);
      setFeedback(
        enable
          ? `Vacation Mode enabled for ${activeStore.name}. Customer ordering is now paused.`
          : `Vacation Mode ended for ${activeStore.name}. Normal store schedule has resumed.`,
      );
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update Vacation Mode.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDetailsWhileOnVacation = async () => {
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      const cleanMessage = sanitizeSuggestionInput(messageDraft, 300);
      const returnIso = parseDraftReturnIso();
      await onSetVacationMode(true, cleanMessage, returnIso);
      setFeedback('Vacation message and return date updated live.');
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to save vacation details.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Main Vacation Showcase Card (Dark Green & Cream Palette) */}
      <section className="overflow-hidden rounded-2xl border border-[#145334]/25 bg-gradient-to-br from-[#072B1E] via-[#0B3B28] to-[#0E4A32] text-[#FAF7EE] shadow-lg">
        <div className="grid grid-cols-1 gap-6 p-6 sm:p-8 lg:grid-cols-12 lg:items-center">
          {/* Left Copy & Status */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200/30 bg-[#FAF7EE]/10 px-3 py-1 text-xs font-bold tracking-wider text-[#FDE68A]">
                🌴 VACATION MODE
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-extrabold uppercase tracking-wider ${
                  isVacationActive
                    ? 'border-amber-300/60 bg-amber-300/20 text-amber-100'
                    : 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    isVacationActive ? 'bg-amber-300 animate-pulse' : 'bg-emerald-300'
                  }`}
                />
                <span>Status: {isVacationActive ? 'ACTIVE' : 'INACTIVE'}</span>
              </span>
            </div>

            {isVacationActive ? (
              <div>
                <h2 className="font-display text-2xl font-extrabold text-[#FAF7EE] sm:text-3xl">
                  🌴 NightBite is currently on vacation.
                </h2>
                <p className="mt-1.5 text-sm font-medium text-[#E6E0CE]">
                  Customer ordering is paused for <strong>{activeStore.name}</strong>. Scheduled open/close hours are overridden until you end Vacation Mode.
                </p>
              </div>
            ) : (
              <div>
                <h2 className="font-display text-2xl font-extrabold text-[#FAF7EE] sm:text-3xl">
                  Holiday &amp; Break Override Control
                </h2>
                <p className="mt-1.5 text-sm text-[#DCE7DF]">
                  Put <strong>{activeStore.name}</strong> into an animated Vacation screen while keeping customer carts, previous orders, and product inventory completely safe.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-3 text-xs">
              <div className="rounded-xl border border-emerald-200/15 bg-[#051F16]/60 px-3.5 py-2.5">
                <p className="font-semibold text-[#FDE68A]">Server-Enforced</p>
                <p className="mt-0.5 text-emerald-100/75">
                  Blocks cart additions &amp; checkout at database level
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200/15 bg-[#051F16]/60 px-3.5 py-2.5">
                <p className="font-semibold text-[#A7F3D0]">Carts &amp; Orders Safe</p>
                <p className="mt-0.5 text-emerald-100/75">
                  Customer carts and active order history stay intact
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200/15 bg-[#051F16]/60 px-3.5 py-2.5">
                <p className="font-semibold text-[#FAF7EE]">Priority #1 Override</p>
                <p className="mt-0.5 text-emerald-100/75">
                  Overrides scheduled open hours until ended
                </p>
              </div>
            </div>
          </div>

          {/* Right Small Vacation Illustration */}
          <div className="lg:col-span-4 flex justify-center">
            <div className="relative flex h-44 w-full max-w-[240px] items-center justify-center rounded-2xl border border-emerald-300/20 bg-gradient-to-b from-[#041811] to-[#0C3B2A] p-4 shadow-inner">
              <svg
                viewBox="0 0 200 150"
                className="h-full w-full"
                role="img"
                aria-label="Tropical night moon and relaxing snack bag icon"
              >
                <circle cx="155" cy="30" r="14" fill="#FDE68A" fillOpacity="0.9" />
                <circle cx="161" cy="27" r="12" fill="#041811" />
                <circle cx="34" cy="24" r="1.8" fill="#FFF7D6" />
                <circle cx="62" cy="18" r="1.4" fill="#FFF7D6" />
                <circle cx="115" cy="22" r="1.6" fill="#FFF7D6" />
                <path d="M10 132 Q100 116 190 132 L190 150 L10 150 Z" fill="#9E7037" />
                <path d="M22 128 C25 90, 35 64, 48 48" stroke="#1E5D3A" strokeWidth="4" strokeLinecap="round" fill="none" />
                <path d="M48 48 C28 42, 18 48, 12 58 M48 48 C65 40, 78 46, 84 56 M48 48 C45 32, 58 28, 66 35" stroke="#34D399" strokeWidth="3.5" strokeLinecap="round" fill="none" />
                {/* Mini Snack Mascot */}
                <rect x="82" y="58" width="46" height="58" rx="8" fill="#FAF7EE" stroke="#CABBA0" strokeWidth="2" />
                <path d="M97 58 C97 46, 113 46, 113 58" fill="none" stroke="#E5D9BF" strokeWidth="3" />
                <rect x="87" y="69" width="16" height="10" rx="3" fill="#18181B" />
                <rect x="107" y="69" width="16" height="10" rx="3" fill="#18181B" />
                <line x1="102" y1="73" x2="108" y2="73" stroke="#18181B" strokeWidth="2.5" />
                <path d="M99 86 Q105 91 111 86" fill="none" stroke="#1F2937" strokeWidth="2.2" strokeLinecap="round" />
                <path d="M108 96 C102 97 98 101 98 106 C98 111 102 115 108 115 C110 115 112 114 114 112 C110 113 106 110 105 106 C104 102 106 98 110 96 Z" fill="#0F5132" />
                {/* Mini Suitcase */}
                <rect x="140" y="84" width="32" height="40" rx="6" fill="#1E5D3A" stroke="#082418" strokeWidth="2" />
                <path d="M150 84 L150 74 L162 74 L162 84" fill="none" stroke="#111827" strokeWidth="2.5" />
                <rect x="146" y="96" width="20" height="8" rx="2" fill="#FAF7EE" />
              </svg>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-700 hover:text-red-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="flex items-start justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#0F5132]" aria-hidden="true" />
            <span className="font-medium">{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss message"
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Configuration & Action Card (Cream Surface) */}
      <section className="rounded-2xl border border-[#0F5132]/15 bg-[#FCF9F1] p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200/80 pb-4">
          <div>
            <h3 className="font-display text-base font-bold text-neutral-900">
              Vacation Display &amp; Action Controls
            </h3>
            <p className="mt-0.5 text-xs text-neutral-600">
              Customize the optional message and expected return date displayed on the customer Vacation Screen.
            </p>
          </div>
          {isVacationActive && storeStatus.expected_return_date && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-950">
              <Calendar className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
              <span>Return: {formatISTDateTime(storeStatus.expected_return_date)}</span>
            </span>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="vacation-message-input"
                className="block text-xs font-semibold text-neutral-800"
              >
                Vacation Message <span className="font-normal text-neutral-500">(Optional)</span>
              </label>
              <span className="text-[10px] text-neutral-400 tabular-nums">
                {messageDraft.trim().length}/300
              </span>
            </div>
            <textarea
              id="vacation-message-input"
              rows={3}
              maxLength={300}
              value={messageDraft}
              onChange={(e) => setMessageDraft(e.target.value)}
              placeholder="e.g. NightBite is taking a short semester break and will reopen right after exams!"
              className="mt-1.5 w-full rounded-xl border border-neutral-300 bg-white p-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="vacation-return-date"
                className="block text-xs font-semibold text-neutral-800"
              >
                Expected Return Date <span className="font-normal text-neutral-500">(Optional)</span>
              </label>
              {returnDateDraft && (
                <button
                  type="button"
                  onClick={() => setReturnDateDraft('')}
                  className="text-[11px] font-semibold text-[#0F5132] hover:underline"
                >
                  Clear Date
                </button>
              )}
            </div>
            <input
              id="vacation-return-date"
              type="datetime-local"
              value={returnDateDraft}
              onChange={(e) => setReturnDateDraft(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm text-neutral-900 focus:border-[#0F5132] focus:outline-none"
            />
            <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-500">
              Leave blank to show &ldquo;Stay tuned for updates :)&rdquo; without any guessed date or countdown.
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200/80 pt-5">
          <div className="flex items-center gap-2 text-xs text-neutral-600">
            <ShieldCheck className="h-4 w-4 text-[#0F5132] shrink-0" aria-hidden="true" />
            <span>
              While on vacation, students can still send product suggestions and track active orders.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isVacationActive ? (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveDetailsWhileOnVacation()}
                  className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#0F5132]/30 bg-white px-4 text-xs font-bold text-[#0F5132] transition-all hover:-translate-y-0.5 hover:bg-emerald-50 active:translate-y-0 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  <span>Save Message &amp; Date</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmAction('disable')}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0F5132] px-5 text-xs font-extrabold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#0B3D26] active:translate-y-0 active:scale-[0.99] disabled:opacity-60"
                >
                  <Unlock className="h-4 w-4" aria-hidden="true" />
                  <span>🔓 END VACATION MODE</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmAction('enable')}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-[#0F5132] to-[#146C43] px-6 text-xs font-extrabold tracking-wide text-[#FAF7EE] shadow-md transition-all hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99] disabled:opacity-60"
              >
                <Palmtree className="h-4 w-4 text-amber-200" aria-hidden="true" />
                <span>🌴 ENABLE VACATION MODE</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="vacation-confirm-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                    confirmAction === 'enable'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-[#0F5132]'
                  }`}
                >
                  {confirmAction === 'enable' ? (
                    <Palmtree className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Unlock className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <h3
                  id="vacation-confirm-title"
                  className="font-display text-base font-bold text-neutral-900"
                >
                  {confirmAction === 'enable'
                    ? 'Enable Vacation Mode?'
                    : 'End Vacation Mode?'}
                </h3>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmAction(null)}
                aria-label="Close"
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-neutral-700">
              {confirmAction === 'enable'
                ? 'Are you sure you want to put NightBite into Vacation Mode?'
                : `Are you sure you want to end Vacation Mode for ${activeStore.name} and resume normal store operations?`}
            </p>

            <ul className="mt-3 space-y-1.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600">
              {confirmAction === 'enable' ? (
                <>
                  <li>• Customer ordering &amp; cart additions pause immediately.</li>
                  <li>• Existing customer carts and past/active orders stay intact.</li>
                  <li>• Overrides scheduled open times until you end Vacation Mode.</li>
                </>
              ) : (
                <>
                  <li>• Restores the normal storefront based on your live open/scheduled state.</li>
                  <li>• Products reappear based on their current stock &amp; active status.</li>
                </>
              )}
            </ul>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmAction(null)}
                className="h-10 rounded-xl border border-neutral-300 bg-white px-4 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmAction(confirmAction === 'enable')}
                className={`inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-bold text-white disabled:opacity-60 ${
                  confirmAction === 'enable'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-[#0F5132] hover:bg-[#0B3D26]'
                }`}
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {confirmAction === 'enable' ? 'Confirm Vacation Mode' : 'End Vacation Mode'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
