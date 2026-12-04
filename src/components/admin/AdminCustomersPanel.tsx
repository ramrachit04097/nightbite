import { useState } from 'react';
import { AlertCircle, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { CustomerSummary } from '../../types/database';
import {
  extractErrorMessage,
  formatISTDate,
  getCustomerDisplayName,
} from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';

interface AdminCustomersPanelProps {
  customers: CustomerSummary[];
  customerLabelMap: Record<string, string>;
  loading: boolean;
  onToggleBlock: (userId: string, block: boolean) => Promise<void>;
}

export function AdminCustomersPanel({
  customers,
  customerLabelMap,
  loading,
  onToggleBlock,
}: AdminCustomersPanelProps) {
  const [target, setTarget] = useState<CustomerSummary | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!target) return;
    setProcessing(true);
    setError(null);
    try {
      await onToggleBlock(target.id, !target.is_blocked);
      setTarget(null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to update customer status.'));
      setTarget(null);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-sm font-semibold text-neutral-900">
          Customer Accounts
        </h2>
        <p className="text-xs text-neutral-500">
          Guest student accounts and order statistics. Blocking prevents new orders while keeping order history intact.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-500">
            <tr>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Joined</th>
              <th className="px-4 py-3 text-right">Orders</th>
              <th className="px-4 py-3 text-right">Completed</th>
              <th className="px-4 py-3 text-right">Cancelled</th>
              <th className="px-4 py-3 text-right">Expired</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-neutral-500">
                  Loading customer accounts...
                </td>
              </tr>
            ) : customers.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-neutral-500">
                  No guest customers registered yet.
                </td>
              </tr>
            ) : (
              customers.map((c) => (
                <tr key={c.id} className="hover:bg-neutral-50/70">
                  <td className="px-4 py-3 font-display text-xs font-semibold text-neutral-900">
                    {getCustomerDisplayName(c.id, customerLabelMap)}
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-600 whitespace-nowrap">
                    {formatISTDate(c.created_at)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-900">
                    {c.total_orders}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#0F5132]">
                    {c.completed_orders}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-neutral-600">
                    {c.cancelled_orders}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-red-700">
                    {c.expired_orders}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">
                    {c.is_blocked ? (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Blocked</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#0F5132]">
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Active</span>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setTarget(c)}
                      className={`h-8 rounded border px-3 text-xs font-medium ${
                        c.is_blocked
                          ? 'border-[#0F5132] text-[#0F5132] hover:bg-emerald-50'
                          : 'border-red-300 text-red-700 hover:bg-red-50'
                      }`}
                    >
                      {c.is_blocked ? 'Unblock' : 'Block'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(target)}
        title={target?.is_blocked ? 'Unblock Customer?' : 'Block Customer?'}
        description={
          target
            ? target.is_blocked
              ? `Allow ${getCustomerDisplayName(target.id, customerLabelMap)} to place orders again.`
              : `Restrict ${getCustomerDisplayName(target.id, customerLabelMap)} from placing new orders. Their existing order history will remain intact.`
            : ''
        }
        confirmLabel={target?.is_blocked ? 'Unblock Customer' : 'Block Customer'}
        tone={target?.is_blocked ? 'primary' : 'danger'}
        loading={processing}
        onConfirm={handleConfirm}
        onCancel={() => setTarget(null)}
      />
    </div>
  );
}
