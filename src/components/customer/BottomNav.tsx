import { Home, ReceiptText, ShoppingBag } from 'lucide-react';

export type CustomerTab = 'home' | 'cart' | 'orders';

interface BottomNavProps {
  activeTab: CustomerTab;
  cartCount: number;
  hasActiveOrder: boolean;
  onSelectTab: (tab: CustomerTab) => void;
}

export function BottomNav({
  activeTab,
  cartCount,
  hasActiveOrder,
  onSelectTab,
}: BottomNavProps) {
  const itemClass = (isActive: boolean) =>
    `relative flex h-14 flex-col items-center justify-center gap-0.5 transition-colors ${
      isActive ? 'text-[#0F5132] font-semibold' : 'text-neutral-500 hover:text-neutral-800'
    }`;

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-neutral-200 bg-white pb-safe"
    >
      <div className="mx-auto grid max-w-2xl grid-cols-3">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className={itemClass(activeTab === 'home')}
        >
          <Home className="w-5 h-5" strokeWidth={activeTab === 'home' ? 2.2 : 1.8} />
          <span className="text-[11px] leading-none">Home</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('cart')}
          className={itemClass(activeTab === 'cart')}
        >
          <div className="relative">
            <ShoppingBag
              className="w-5 h-5"
              strokeWidth={activeTab === 'cart' ? 2.2 : 1.8}
            />
            {cartCount > 0 && (
              <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0F5132] px-1 font-mono text-[10px] font-semibold tabular-nums text-white">
                {cartCount}
              </span>
            )}
          </div>
          <span className="text-[11px] leading-none">Cart</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('orders')}
          className={itemClass(activeTab === 'orders')}
        >
          <div className="relative">
            <ReceiptText
              className="w-5 h-5"
              strokeWidth={activeTab === 'orders' ? 2.2 : 1.8}
            />
            {hasActiveOrder && activeTab !== 'orders' && (
              <span className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-[#0F5132]" />
            )}
          </div>
          <span className="text-[11px] leading-none">My Orders</span>
        </button>
      </div>
    </nav>
  );
}
