import { CheckCircle2, Clock, Hourglass, XCircle, AlertTriangle, Ban } from 'lucide-react';
import { OrderStatus } from '../types/database';

interface StatusLabelProps {
  status: OrderStatus;
  readyText?: boolean;
}

const STATUS_META: Record<
  OrderStatus,
  { label: string; colorClass: string; Icon: typeof Clock }
> = {
  [OrderStatus.PENDING]: {
    label: 'IN QUEUE',
    colorClass: 'text-amber-700',
    Icon: Hourglass,
  },
  [OrderStatus.ACCEPTED]: {
    label: 'ACCEPTED',
    colorClass: 'text-[#0F5132]',
    Icon: Clock,
  },
  [OrderStatus.COMPLETED]: {
    label: 'COMPLETED',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  [OrderStatus.REJECTED]: {
    label: 'REJECTED',
    colorClass: 'text-red-700',
    Icon: Ban,
  },
  [OrderStatus.CANCELLED]: {
    label: 'CANCELLED',
    colorClass: 'text-neutral-600',
    Icon: XCircle,
  },
  [OrderStatus.EXPIRED]: {
    label: 'EXPIRED',
    colorClass: 'text-red-700',
    Icon: AlertTriangle,
  },
};

export function StatusLabel({ status, readyText = false }: StatusLabelProps) {
  const meta = STATUS_META[status] ?? STATUS_META[OrderStatus.PENDING];
  const Icon = meta.Icon;
  const text = readyText && status === OrderStatus.ACCEPTED ? 'READY FOR COLLECTION' : meta.label;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide ${meta.colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}
