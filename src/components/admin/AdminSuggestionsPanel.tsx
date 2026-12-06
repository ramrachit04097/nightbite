import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Eye,
  Flame,
  Inbox,
  Loader2,
  PackageCheck,
  Search,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  type GroupedSuggestionDemand,
  type ProductSuggestion,
  type StoreId,
  type SuggestionStatus,
  getStoreConfig,
} from '../../types/database';
import { extractErrorMessage, formatISTDateTime } from '../../utils/format';

interface AdminSuggestionsPanelProps {
  adminStore: StoreId;
  suggestions: ProductSuggestion[];
  customerLabelMap: Record<string, string>;
  loading: boolean;
  migrationMissing: boolean;
  onUpdateStatus: (suggestionId: string, status: SuggestionStatus) => Promise<void>;
}

type StatusFilter = 'ALL' | SuggestionStatus;
type SortOption = 'newest' | 'most_requested' | 'category';

const STATUS_CONFIG: Record<
  SuggestionStatus,
  { label: string; badgeClass: string }
> = {
  NEW: {
    label: 'New',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  REVIEWED: {
    label: 'Reviewed',
    badgeClass: 'border-sky-300 bg-sky-50 text-sky-900',
  },
  APPROVED: {
    label: 'Approved',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-[#0F5132]',
  },
  ADDED_TO_INVENTORY: {
    label: 'Added to Inventory',
    badgeClass: 'border-lime-400 bg-lime-50 text-lime-900',
  },
  REJECTED: {
    label: 'Rejected',
    badgeClass: 'border-neutral-300 bg-neutral-100 text-neutral-600',
  },
};

export function AdminSuggestionsPanel({
  adminStore,
  suggestions,
  customerLabelMap,
  loading,
  migrationMissing,
  onUpdateStatus,
}: AdminSuggestionsPanelProps) {
  const activeStore = getStoreConfig(adminStore);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [selectedSuggestion, setSelectedSuggestion] = useState<ProductSuggestion | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const summary = useMemo(() => {
    const counts = {
      total: suggestions.length,
      newCount: 0,
      reviewedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      addedCount: 0,
    };
    for (const s of suggestions) {
      if (s.status === 'NEW') counts.newCount += 1;
      else if (s.status === 'REVIEWED') counts.reviewedCount += 1;
      else if (s.status === 'APPROVED') counts.approvedCount += 1;
      else if (s.status === 'REJECTED') counts.rejectedCount += 1;
      else if (s.status === 'ADDED_TO_INVENTORY') counts.addedCount += 1;
    }
    return counts;
  }, [suggestions]);

  const groupedDemand = useMemo<GroupedSuggestionDemand[]>(() => {
    const map = new Map<string, GroupedSuggestionDemand>();
    for (const item of suggestions) {
      const key = (item.normalized_name || item.product_name.trim().toLowerCase()).trim();
      let entry = map.get(key);
      if (!entry) {
        entry = {
          normalized_name: key,
          display_name: item.product_name,
          request_count: 0,
          latest_created_at: item.created_at,
          categories: [],
          statuses: {
            NEW: 0,
            REVIEWED: 0,
            APPROVED: 0,
            REJECTED: 0,
            ADDED_TO_INVENTORY: 0,
          },
        };
        map.set(key, entry);
      }
      entry.request_count += 1;
      if (new Date(item.created_at).getTime() > new Date(entry.latest_created_at).getTime()) {
        entry.latest_created_at = item.created_at;
        entry.display_name = item.product_name;
      }
      if (item.category && !entry.categories.includes(item.category)) {
        entry.categories.push(item.category);
      }
      entry.statuses[item.status] = (entry.statuses[item.status] ?? 0) + 1;
    }

    return [...map.values()].sort((a, b) => {
      if (b.request_count !== a.request_count) {
        return b.request_count - a.request_count;
      }
      return new Date(b.latest_created_at).getTime() - new Date(a.latest_created_at).getTime();
    });
  }, [suggestions]);

  const demandCountByNorm = useMemo(() => {
    const counts = new Map<string, number>();
    for (const group of groupedDemand) {
      counts.set(group.normalized_name, group.request_count);
    }
    return counts;
  }, [groupedDemand]);

  const resolveCustomerLabel = (item: ProductSuggestion): string => {
    if (item.customer_label && item.customer_label.trim()) {
      return item.customer_label.trim();
    }
    return customerLabelMap[item.user_id] ?? 'Guest User';
  };

  const filteredSuggestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = suggestions.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      const customerName = resolveCustomerLabel(item).toLowerCase();
      return (
        item.product_name.toLowerCase().includes(q) ||
        (item.category ?? '').toLowerCase().includes(q) ||
        (item.additional_details ?? '').toLowerCase().includes(q) ||
        customerName.includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'most_requested') {
        const countA = demandCountByNorm.get((a.normalized_name || a.product_name.toLowerCase()).trim()) ?? 1;
        const countB = demandCountByNorm.get((b.normalized_name || b.product_name.toLowerCase()).trim()) ?? 1;
        if (countB !== countA) return countB - countA;
      } else if (sortBy === 'category') {
        const catA = (a.category ?? 'zzz').toLowerCase();
        const catB = (b.category ?? 'zzz').toLowerCase();
        if (catA !== catB) return catA.localeCompare(catB);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [suggestions, searchQuery, statusFilter, sortBy, demandCountByNorm, customerLabelMap]);

  const handleStatusChange = async (suggestionId: string, nextStatus: SuggestionStatus) => {
    setActionError(null);
    setUpdatingId(suggestionId);
    try {
      await onUpdateStatus(suggestionId, nextStatus);
      setSelectedSuggestion((prev) =>
        prev && prev.id === suggestionId ? { ...prev, status: nextStatus } : prev,
      );
    } catch (err) {
      setActionError(extractErrorMessage(err, 'Failed to update suggestion status.'));
    } finally {
      setUpdatingId(null);
    }
  };

  const filterTabs: { id: StatusFilter; label: string; count: number }[] = [
    { id: 'ALL', label: 'All', count: summary.total },
    { id: 'NEW', label: 'New', count: summary.newCount },
    { id: 'REVIEWED', label: 'Reviewed', count: summary.reviewedCount },
    { id: 'APPROVED', label: 'Approved', count: summary.approvedCount },
    { id: 'ADDED_TO_INVENTORY', label: 'Added to Inventory', count: summary.addedCount },
    { id: 'REJECTED', label: 'Rejected', count: summary.rejectedCount },
  ];

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-5">
        <div>
          <h2 className="font-display text-lg font-bold text-neutral-900">
            💌 CUSTOMER SUGGESTIONS
          </h2>
          <p className="mt-0.5 text-xs text-neutral-500">
            Review product ideas submitted by {activeStore.name} students. Suggestions are tracked separately and never auto-added to your live menu.
          </p>
        </div>
        {summary.newCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900">
            <Sparkles className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
            <span>{summary.newCount} Unread New Suggestion{summary.newCount === 1 ? '' : 's'}</span>
          </span>
        )}
      </div>

      {migrationMissing && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <div>
            <p className="font-bold">Supabase Migration Required</p>
            <p className="mt-0.5">
              Run <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">supabase/migrations/023_vacation_mode_and_suggestions.sql</code> in your Supabase SQL Editor to enable live product suggestions and server-side Vacation Mode locks.
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="text-red-700 hover:text-red-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Total
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-neutral-900 tabular-nums">
            {summary.total}
          </p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            New
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-900 tabular-nums">
            {summary.newCount}
          </p>
        </div>
        <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-800">
            Reviewed
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-sky-900 tabular-nums">
            {summary.reviewedCount}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0F5132]">
            Approved
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-[#0F5132] tabular-nums">
            {summary.approvedCount}
          </p>
        </div>
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 col-span-2 sm:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Rejected
          </p>
          <p className="mt-1 font-display text-2xl font-bold text-neutral-700 tabular-nums">
            {summary.rejectedCount}
          </p>
        </div>
      </div>

      {/* Most Requested Products Leaderboard */}
      {groupedDemand.length > 0 && (
        <section className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 via-white to-amber-50/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F5132] text-amber-200">
                <Flame className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-display text-sm font-bold text-neutral-900">
                  Most Requested Products
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Grouped by product demand across individual submissions. Click any item to filter.
                </p>
              </div>
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs font-semibold text-[#0F5132] hover:underline"
              >
                Clear filter
              </button>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {groupedDemand.slice(0, 6).map((group) => (
              <button
                key={group.normalized_name}
                type="button"
                onClick={() => setSearchQuery(group.display_name)}
                className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-left transition-all hover:border-[#0F5132] hover:shadow-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-bold text-neutral-900">
                    {group.display_name}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-neutral-500">
                    {group.categories.length > 0 ? group.categories.join(', ') : 'Uncategorized'}
                  </p>
                </div>
                <span className="shrink-0 rounded-lg bg-[#0F5132] px-2.5 py-1 text-xs font-bold text-white tabular-nums">
                  {group.request_count} {group.request_count === 1 ? 'req' : 'reqs'}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Search, Filter Tabs & Sort Controls */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search product name, details, category, or user..."
              className="h-10 w-full rounded-lg border border-neutral-300 bg-white pl-9 pr-3 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-[#0F5132] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="suggestions-sort" className="text-xs font-medium text-neutral-500">
              Sort:
            </label>
            <select
              id="suggestions-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="h-10 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-800 focus:border-[#0F5132] focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="most_requested">Most requested</option>
              <option value="category">Category</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filterTabs.map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#0F5132] bg-[#0F5132] text-white'
                    : 'border-neutral-200 bg-neutral-50 text-neutral-600 hover:bg-neutral-100'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`tabular-nums text-[11px] ${
                    active ? 'text-emerald-200' : 'text-neutral-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Suggestions Table / Empty State */}
      {loading ? (
        <div className="space-y-2.5">
          <div className="h-16 rounded-xl border border-neutral-200 bg-white animate-pulse" />
          <div className="h-16 rounded-xl border border-neutral-200 bg-white animate-pulse" />
        </div>
      ) : filteredSuggestions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-neutral-300 bg-white p-10 text-center">
          <Inbox className="mx-auto h-8 w-8 text-neutral-300" aria-hidden="true" />
          <p className="mt-2 font-display text-sm font-bold text-neutral-800">
            No suggestions match your filters
          </p>
          <p className="mt-1 text-xs text-neutral-500">
            {suggestions.length === 0
              ? 'Customer product suggestions submitted during Vacation Mode will appear here live.'
              : 'Try clearing your search query or switching the status tab.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-4 py-3">Product Name</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Additional Details</th>
                  <th className="px-4 py-3">Submitted By</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredSuggestions.map((item) => {
                  const statusMeta = STATUS_CONFIG[item.status] ?? STATUS_CONFIG.NEW;
                  const demandCount =
                    demandCountByNorm.get(
                      (item.normalized_name || item.product_name.toLowerCase()).trim(),
                    ) ?? 1;
                  const busy = updatingId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors hover:bg-neutral-50/70 ${
                        item.status === 'NEW' ? 'bg-amber-50/20' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5 align-top">
                        <div className="flex items-center gap-2">
                          <span className="font-display text-sm font-bold text-neutral-900">
                            {item.product_name}
                          </span>
                          {demandCount > 1 && (
                            <span
                              title={`Requested ${demandCount} times`}
                              className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-[#0F5132] tabular-nums"
                            >
                              ×{demandCount}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap text-neutral-700">
                        {item.category || <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="px-4 py-3.5 align-top max-w-[220px]">
                        {item.additional_details ? (
                          <button
                            type="button"
                            onClick={() => setSelectedSuggestion(item)}
                            className="line-clamp-2 text-left text-neutral-700 hover:text-[#0F5132] hover:underline"
                          >
                            {item.additional_details}
                          </button>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap font-medium text-neutral-800">
                        {resolveCustomerLabel(item)}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap text-neutral-500">
                        {formatISTDateTime(item.created_at)}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedSuggestion(item)}
                            title="View full suggestion"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>View</span>
                          </button>
                          {item.status === 'NEW' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStatusChange(item.id, 'REVIEWED')}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Check className="h-3 w-3" />
                              )}
                              <span>Reviewed</span>
                            </button>
                          )}
                          {item.status !== 'APPROVED' && item.status !== 'ADDED_TO_INVENTORY' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStatusChange(item.id, 'APPROVED')}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-[#0F5132] hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Approve</span>
                            </button>
                          )}
                          {item.status === 'APPROVED' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleStatusChange(item.id, 'ADDED_TO_INVENTORY')
                              }
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-lime-300 bg-lime-50 px-2 text-[11px] font-semibold text-lime-900 hover:bg-lime-100 disabled:opacity-50"
                            >
                              <PackageCheck className="h-3 w-3" />
                              <span>Added</span>
                            </button>
                          )}
                          {item.status !== 'REJECTED' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStatusChange(item.id, 'REJECTED')}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                            >
                              <XCircle className="h-3 w-3" />
                              <span>Reject</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Full Suggestion Detail Modal */}
      {selectedSuggestion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="suggestion-detail-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    id="suggestion-detail-title"
                    className="font-display text-lg font-bold text-neutral-900"
                  >
                    {selectedSuggestion.product_name}
                  </h3>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      (STATUS_CONFIG[selectedSuggestion.status] ?? STATUS_CONFIG.NEW).badgeClass
                    }`}
                  >
                    {(STATUS_CONFIG[selectedSuggestion.status] ?? STATUS_CONFIG.NEW).label}
                  </span>
                </div>
                <p className="mt-1 text-xs text-neutral-500">
                  Submitted by <strong>{resolveCustomerLabel(selectedSuggestion)}</strong> on{' '}
                  {formatISTDateTime(selectedSuggestion.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSuggestion(null)}
                aria-label="Close"
                className="rounded-md p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-neutral-500">Category</span>
                <span className="font-semibold text-neutral-900">
                  {selectedSuggestion.category || 'Not specified'}
                </span>
              </div>
              <div className="border-t border-neutral-200 pt-3">
                <span className="block font-medium text-neutral-500">Additional Details</span>
                <p className="mt-1 whitespace-pre-line text-sm text-neutral-800 break-words">
                  {selectedSuggestion.additional_details || 'No extra flavour/size details provided.'}
                </p>
              </div>
            </div>

            <div className="mt-5">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                Update Status (Tracking Only)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={updatingId === selectedSuggestion.id}
                  onClick={() => void handleStatusChange(selectedSuggestion.id, 'REVIEWED')}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Mark as Reviewed</span>
                </button>
                <button
                  type="button"
                  disabled={updatingId === selectedSuggestion.id}
                  onClick={() => void handleStatusChange(selectedSuggestion.id, 'APPROVED')}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-[#0F5132] hover:bg-emerald-100 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Approve</span>
                </button>
                <button
                  type="button"
                  disabled={updatingId === selectedSuggestion.id}
                  onClick={() =>
                    void handleStatusChange(selectedSuggestion.id, 'ADDED_TO_INVENTORY')
                  }
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-lime-300 bg-lime-50 px-3 text-xs font-semibold text-lime-900 hover:bg-lime-100 disabled:opacity-50"
                >
                  <PackageCheck className="h-3.5 w-3.5" />
                  <span>Mark Added to Inventory</span>
                </button>
                <button
                  type="button"
                  disabled={updatingId === selectedSuggestion.id}
                  onClick={() => void handleStatusChange(selectedSuggestion.id, 'REJECTED')}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Reject</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
