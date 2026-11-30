import { Building2 } from 'lucide-react';
import { STORES, type StoreId } from '../types/database';

interface StoreSelectorProps {
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  compact?: boolean;
  label?: string;
}

export function StoreSelector({
  selectedStore,
  onSelectStore,
  compact = false,
  label = 'Select Store',
}: StoreSelectorProps) {
  if (compact) {
    return (
      <div
        className="inline-flex items-center rounded-lg border border-neutral-200 bg-neutral-100 p-0.5"
        role="group"
        aria-label="Select store"
      >
        {STORES.map((store) => {
          const active = store.id === selectedStore;
          return (
            <button
              key={store.id}
              type="button"
              onClick={() => onSelectStore(store.id)}
              aria-pressed={active}
              className={`h-7 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0F5132] text-white shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              {store.name}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="w-full">
      <span className="block text-xs font-medium text-neutral-700 mb-2">{label}</span>
      <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label={label}>
        {STORES.map((store) => {
          const active = store.id === selectedStore;
          return (
            <button
              key={store.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onSelectStore(store.id)}
              className={`flex items-center gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                active
                  ? 'border-[#0F5132] bg-emerald-50/70 text-[#0F5132]'
                  : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50'
              }`}
            >
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                  active ? 'bg-[#0F5132] text-white' : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                <Building2 className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="font-display text-sm font-bold leading-tight truncate">
                  {store.name}
                </p>
                <p
                  className={`mt-0.5 text-[11px] truncate ${
                    active ? 'text-[#0F5132]/80' : 'text-neutral-500'
                  }`}
                >
                  Hostel Store
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
