import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Loader2,
  ReceiptText,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  fetchMySuggestionsCustomer,
  submitProductSuggestion,
} from '../../services/nightbiteApi';
import {
  getStoreConfig,
  SUGGESTION_CATEGORIES,
  type ProductSuggestion,
  type StoreId,
  type SuggestionStatus,
} from '../../types/database';
import {
  extractErrorMessage,
  formatISTDate,
  formatISTDateTime,
  sanitizeSuggestionInput,
} from '../../utils/format';
import { NightBiteLogo } from '../NightBiteLogo';
import { StoreSelector } from '../StoreSelector';

interface VacationScreenProps {
  selectedStore: StoreId;
  onSelectStore: (storeId: StoreId) => void;
  customerUserId: string;
  vacationMessage?: string;
  expectedReturnDate?: string | null;
  hasActiveOrder: boolean;
  onViewOrders: () => void;
  previewMode?: boolean;
}

const STARS: { top: string; left: string; size: string; animClass: string }[] = [
  { top: '6%', left: '12%', size: 'h-1 w-1', animClass: 'vac-star-a' },
  { top: '10%', left: '26%', size: 'h-1.5 w-1.5', animClass: 'vac-star-b' },
  { top: '14%', left: '42%', size: 'h-1 w-1', animClass: 'vac-star-c' },
  { top: '8%', left: '58%', size: 'h-1 w-1', animClass: 'vac-star-a' },
  { top: '18%', left: '72%', size: 'h-1.5 w-1.5', animClass: 'vac-star-b' },
  { top: '24%', left: '18%', size: 'h-1 w-1', animClass: 'vac-star-c' },
  { top: '22%', left: '88%', size: 'h-1 w-1', animClass: 'vac-star-a' },
  { top: '31%', left: '8%', size: 'h-1.5 w-1.5', animClass: 'vac-star-b' },
  { top: '34%', left: '82%', size: 'h-1 w-1', animClass: 'vac-star-c' },
  { top: '42%', left: '14%', size: 'h-1 w-1', animClass: 'vac-star-a' },
  { top: '47%', left: '91%', size: 'h-1.5 w-1.5', animClass: 'vac-star-b' },
];

const SUGGESTION_STATUS_META: Record<
  SuggestionStatus,
  { label: string; badgeClass: string }
> = {
  NEW: {
    label: 'Sent',
    badgeClass: 'border-amber-300/35 bg-amber-400/15 text-amber-200',
  },
  REVIEWED: {
    label: 'Reviewed',
    badgeClass: 'border-sky-300/35 bg-sky-400/15 text-sky-200',
  },
  APPROVED: {
    label: 'Approved',
    badgeClass: 'border-emerald-300/40 bg-emerald-400/20 text-emerald-200',
  },
  ADDED_TO_INVENTORY: {
    label: 'Added to Menu',
    badgeClass: 'border-lime-300/45 bg-lime-400/25 text-lime-100',
  },
  REJECTED: {
    label: 'Not Planned',
    badgeClass: 'border-neutral-400/30 bg-neutral-500/20 text-neutral-300',
  },
};

export function VacationScreen({
  selectedStore,
  onSelectStore,
  customerUserId,
  vacationMessage = '',
  expectedReturnDate = null,
  hasActiveOrder,
  onViewOrders,
  previewMode = false,
}: VacationScreenProps) {
  const activeStore = getStoreConfig(selectedStore);
  const trimmedVacMsg = vacationMessage.trim();

  const [productName, setProductName] = useState('');
  const [category, setCategory] = useState('');
  const [additionalDetails, setAdditionalDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastSubmitted, setLastSubmitted] = useState<ProductSuggestion | null>(null);
  const [mySuggestions, setMySuggestions] = useState<ProductSuggestion[]>([]);

  const loadMySuggestions = useCallback(async () => {
    if (previewMode || !customerUserId || customerUserId === 'preview00') return;
    try {
      const rows = await fetchMySuggestionsCustomer(customerUserId, selectedStore);
      setMySuggestions(rows);
    } catch {
      // Non-blocking
    }
  }, [customerUserId, selectedStore, previewMode]);

  useEffect(() => {
    setLastSubmitted(null);
    setSubmitError(null);
    void loadMySuggestions();
  }, [selectedStore, loadMySuggestions]);

  const formattedReturnLabel = (() => {
    if (!expectedReturnDate) return null;
    const parsed = new Date(expectedReturnDate);
    if (Number.isNaN(parsed.getTime())) return null;
    const hasSpecificClock =
      parsed.getHours() !== 0 || parsed.getMinutes() !== 0;
    return hasSpecificClock
      ? formatISTDateTime(expectedReturnDate)
      : formatISTDate(expectedReturnDate);
  })();

  const handleSubmitSuggestion = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    const cleanName = sanitizeSuggestionInput(productName, 100).replace(/\s+/g, ' ');
    if (!cleanName) {
      setSubmitError('Please enter a snack or product name before sending.');
      return;
    }

    if (previewMode) {
      const nowIso = new Date().toISOString();
      const simulated: ProductSuggestion = {
        id: `preview-${Date.now()}`,
        store_id: selectedStore,
        user_id: customerUserId,
        product_name: cleanName,
        normalized_name: cleanName.toLowerCase(),
        category: category || null,
        additional_details: sanitizeSuggestionInput(additionalDetails, 300) || null,
        status: 'NEW',
        created_at: nowIso,
        updated_at: nowIso,
      };
      setLastSubmitted(simulated);
      setMySuggestions((prev) => [simulated, ...prev]);
      setProductName('');
      setCategory('');
      setAdditionalDetails('');
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitProductSuggestion(selectedStore, {
        productName: cleanName,
        category: category || null,
        additionalDetails: additionalDetails || null,
      });
      setLastSubmitted(created);
      setProductName('');
      setCategory('');
      setAdditionalDetails('');
      setMySuggestions((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
    } catch (err) {
      setSubmitError(extractErrorMessage(err, 'Could not send your suggestion. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-b from-[#04140F] via-[#07231A] to-[#04130D] text-[#FAF7EE] pb-28">
      {/* Ambient Tropical Night Sky Backdrop */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {/* Soft Moonlit Horizon Wash */}
        <div className="absolute -top-24 right-[-10%] h-72 w-72 rounded-full bg-amber-200/10 blur-3xl" />
        <div className="absolute top-1/3 -left-24 h-80 w-80 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="absolute bottom-0 inset-x-0 h-56 bg-gradient-to-t from-[#030E0A] via-[#061C14]/85 to-transparent" />

        {/* Twinkling Stars */}
        {STARS.map((star, idx) => (
          <span
            key={idx}
            className={`absolute rounded-full bg-[#FFF7D6] shadow-[0_0_8px_rgba(255,247,214,0.85)] ${star.top} ${star.left} ${star.size} ${star.animClass}`}
          />
        ))}

        {/* Floating Warm Fireflies / Night Glow Particles */}
        <span className="vac-firefly-a absolute top-[28%] left-[22%] h-2 w-2 rounded-full bg-amber-200/70 blur-[1px]" />
        <span className="vac-firefly-b absolute top-[44%] right-[20%] h-2 w-2 rounded-full bg-emerald-200/60 blur-[1px]" />
        <span className="vac-firefly-a absolute top-[62%] left-[78%] h-1.5 w-1.5 rounded-full bg-amber-100/65 blur-[1px]" />

        {/* Glowing Crescent Moon Top Right */}
        <div className="vac-moon-float absolute top-16 right-6 sm:right-14 md:right-24">
          <svg
            viewBox="0 0 80 80"
            className="h-14 w-14 sm:h-16 sm:w-16"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M46.5 11.5C32.4 13.7 21.8 25.9 21.8 40.5C21.8 56.7 35 69.9 51.2 69.9C58.7 69.9 65.5 67.1 70.7 62.4C67.4 63.3 63.8 63.8 60.2 63.8C42.9 63.8 28.9 49.8 28.9 32.5C28.9 23.4 32.8 15.2 39 9.5C41.4 9.9 44 10.6 46.5 11.5Z"
              fill="#FDE68A"
            />
            <path
              d="M46.5 11.5C32.4 13.7 21.8 25.9 21.8 40.5C21.8 56.7 35 69.9 51.2 69.9C58.7 69.9 65.5 67.1 70.7 62.4C67.4 63.3 63.8 63.8 60.2 63.8C42.9 63.8 28.9 49.8 28.9 32.5C28.9 23.4 32.8 15.2 39 9.5C41.4 9.9 44 10.6 46.5 11.5Z"
              fill="url(#moonWarmGrad)"
            />
            <defs>
              <linearGradient id="moonWarmGrad" x1="22" y1="10" x2="68" y2="68" gradientUnits="userSpaceOnUse">
                <stop stopColor="#FFF6CC" />
                <stop offset="1" stopColor="#F5C451" />
              </linearGradient>
            </defs>
          </svg>
        </div>

        {/* Swaying Left Palm Fronds */}
        <svg
          viewBox="0 0 220 220"
          className="vac-palm-left absolute -top-2 -left-8 h-40 w-40 sm:h-56 sm:w-56 opacity-90"
          fill="none"
        >
          <path d="M-8 10 C45 12, 95 28, 138 66 C98 44, 52 38, -8 40 Z" fill="#13422B" />
          <path d="M-8 24 C42 42, 78 68, 112 114 C75 82, 40 62, -10 56 Z" fill="#1A5437" />
          <path d="M-6 4 C55 -4, 118 4, 168 30 C118 22, 66 20, -6 22 Z" fill="#236641" />
          <path d="M12 -10 C42 26, 62 70, 68 124 C45 78, 22 42, -6 14 Z" fill="#0F3522" />
        </svg>

        {/* Swaying Right Palm Fronds */}
        <svg
          viewBox="0 0 220 220"
          className="vac-palm-right absolute top-24 -right-10 h-36 w-36 sm:h-48 sm:w-48 opacity-85"
          fill="none"
        >
          <path d="M228 24 C172 24, 120 42, 78 82 C122 58, 170 50, 228 52 Z" fill="#164930" />
          <path d="M228 42 C178 58, 140 86, 108 134 C146 98, 182 78, 230 72 Z" fill="#1F5D3D" />
          <path d="M228 14 C168 4, 108 14, 58 42 C108 32, 162 28, 228 32 Z" fill="#266D46" />
        </svg>
      </div>

      {/* Sticky Brand Header (Preserves NightBite Logo Position + Store Selector) */}
      <header className="sticky top-0 z-30 border-b border-emerald-400/15 bg-[#051812]/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <NightBiteLogo size="sm" tone="dark" />
            <span className="hidden sm:inline-block border-l border-emerald-400/25 pl-2.5 text-[11px] font-medium tracking-wide text-emerald-200/80">
              Snacks. Anytime.
            </span>
          </div>
          <span className="rounded-md border border-amber-300/35 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-amber-200">
            🌴 On Vacation
          </span>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-2xl px-4 pt-3 space-y-5">
        {/* Store Switcher (Allows switching between Ganga B & Vedavati) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="rounded-lg bg-white/95 p-0.5 shadow-sm">
            <StoreSelector
              compact
              selectedStore={selectedStore}
              onSelectStore={onSelectStore}
            />
          </div>
          <span className="text-[11px] font-medium text-emerald-200/80">
            {activeStore.subtitle}
          </span>
        </div>

        {/* Hero Animated Tropical Beach Illustration (SVG / HTML / CSS) */}
        <section
          aria-label="NightBite Vacation Scene"
          className="vac-enter-scene relative overflow-hidden rounded-2xl border border-emerald-400/20 bg-gradient-to-b from-[#07261C]/75 via-[#0B3326]/70 to-[#143728]/80 pt-3 shadow-2xl"
        >
          {/* Ocean & Moonbeam Shimmer */}
          <div className="relative w-full">
            <svg
              viewBox="0 0 640 285"
              className="w-full h-auto block select-none"
              role="img"
              aria-label="Illustration of NightBite snack bag mascot relaxing in a beach chair next to an On Vacation sign and NightBite suitcase"
            >
              <defs>
                <linearGradient id="oceanNight" x1="0" y1="150" x2="0" y2="225" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#093832" />
                  <stop offset="1" stopColor="#0D4B40" />
                </linearGradient>
                <linearGradient id="warmSand" x1="0" y1="205" x2="0" y2="285" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#B88342" />
                  <stop offset="0.5" stopColor="#94652E" />
                  <stop offset="1" stopColor="#5C3D1A" />
                </linearGradient>
                <linearGradient id="woodSign" x1="40" y1="68" x2="185" y2="145" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#DFA559" />
                  <stop offset="1" stopColor="#B27632" />
                </linearGradient>
                <linearGradient id="bagCream" x1="255" y1="55" x2="385" y2="180" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#FFFDF5" />
                  <stop offset="1" stopColor="#E6DCC6" />
                </linearGradient>
                <linearGradient id="suitcaseGreen" x1="470" y1="120" x2="570" y2="245" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#265A3D" />
                  <stop offset="1" stopColor="#123622" />
                </linearGradient>
              </defs>

              {/* Distant Tropical Hills */}
              <path d="M0 178 Q95 142 205 174 T435 168 T640 174 L640 205 L0 205 Z" fill="#062219" />

              {/* Moonlit Sea */}
              <rect x="0" y="176" width="640" height="44" fill="url(#oceanNight)" />
              <g className="vac-water-shimmer">
                <ellipse cx="475" cy="190" rx="58" ry="3" fill="#FDE68A" fillOpacity="0.35" />
                <ellipse cx="485" cy="199" rx="40" ry="2.2" fill="#FDE68A" fillOpacity="0.28" />
                <ellipse cx="135" cy="194" rx="42" ry="2" fill="#99F6E4" fillOpacity="0.18" />
              </g>

              {/* Golden Sandy Shoreline */}
              <path d="M0 212 Q180 198 345 207 T640 206 L640 285 L0 285 Z" fill="url(#warmSand)" />
              <ellipse cx="320" cy="242" rx="145" ry="15" fill="#291B0B" fillOpacity="0.32" />
              <ellipse cx="520" cy="248" rx="64" ry="9" fill="#291B0B" fillOpacity="0.34" />
              <ellipse cx="115" cy="245" rx="52" ry="9" fill="#291B0B" fillOpacity="0.32" />

              {/* Wooden "On Vacation!" Sign Post */}
              <g>
                <rect x="103" y="48" width="16" height="184" rx="4" fill="#6F441C" />
                <rect x="107" y="48" width="5" height="184" rx="2" fill="#8C5928" />
                <g transform="rotate(-6 112 104)">
                  <rect x="34" y="64" width="156" height="82" rx="8" fill="url(#woodSign)" stroke="#74461B" strokeWidth="3" />
                  <line x1="36" y1="91" x2="188" y2="91" stroke="#855120" strokeWidth="1.8" strokeOpacity="0.55" />
                  <line x1="36" y1="118" x2="188" y2="118" stroke="#855120" strokeWidth="1.8" strokeOpacity="0.55" />
                  <circle cx="111" cy="73" r="3" fill="#5A3311" />
                  <text
                    x="94"
                    y="96"
                    textAnchor="middle"
                    fill="#143D22"
                    fontSize="20"
                    fontWeight="800"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    On
                  </text>
                  <text
                    x="112"
                    y="126"
                    textAnchor="middle"
                    fill="#143D22"
                    fontSize="21"
                    fontWeight="800"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    Vacation!
                  </text>
                  {/* Little Palm Icon on Sign */}
                  <path d="M150 96 C150 86, 152 80, 153 76" stroke="#143D22" strokeWidth="2.5" strokeLinecap="round" />
                  <path d="M152 77 C144 73, 139 75, 137 79 M152 77 C159 73, 164 75, 166 79 M152 77 C147 70, 152 67, 156 71" stroke="#143D22" strokeWidth="2.2" strokeLinecap="round" />
                  <path d="M62 135 Q112 130 162 135" stroke="#143D22" strokeWidth="2.4" strokeLinecap="round" />
                </g>
              </g>

              {/* Coconut Drink with Striped Straw & Umbrella */}
              <g transform="translate(80 184)">
                {/* Umbrella Stick & Canopy */}
                <line x1="20" y1="18" x2="5" y2="-16" stroke="#D9A35F" strokeWidth="2.5" strokeLinecap="round" />
                <path d="M-14 -14 Q6 -30 28 -10 Z" fill="#65A30D" stroke="#365314" strokeWidth="1.5" />
                <line x1="5" y1="-21" x2="5" y2="-12" stroke="#BEF264" strokeWidth="1.5" />
                {/* Straw */}
                <path d="M36 14 L48 -6 L62 -8" fill="none" stroke="#FED7AA" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M36 14 L48 -6" fill="none" stroke="#EA580C" strokeWidth="4" strokeDasharray="3 4" />
                {/* Coconut Shell */}
                <ellipse cx="28" cy="30" rx="28" ry="26" fill="#6D3F1C" stroke="#45250D" strokeWidth="2" />
                <ellipse cx="28" cy="12" rx="22" ry="7" fill="#D6C7A9" stroke="#532E12" strokeWidth="2" />
                <ellipse cx="28" cy="12" rx="16" ry="4.5" fill="#F6F2E9" />
              </g>

              {/* Wooden Striped Beach Lounge Chair */}
              <g>
                {/* Back Chair Frame Legs */}
                <path d="M210 238 L398 112" stroke="#8C5320" strokeWidth="12" strokeLinecap="round" />
                <path d="M404 118 L434 242" stroke="#6E3E14" strokeWidth="10" strokeLinecap="round" />
                <path d="M196 204 L236 244" stroke="#6E3E14" strokeWidth="10" strokeLinecap="round" />
                <path d="M204 202 L380 202 L408 118" fill="none" stroke="#A6652A" strokeWidth="8" strokeLinejoin="round" />

                {/* Green & Cream Striped Canvas Sling */}
                <polygon points="212,196 364,196 420,108 320,108" fill="#FAF4E4" stroke="#1E5132" strokeWidth="3" />
                <polygon points="236,196 262,196 346,108 328,108" fill="#1F5E3B" />
                <polygon points="286,196 314,196 378,108 358,108" fill="#1F5E3B" />
                <polygon points="336,196 362,196 410,108 390,108" fill="#1F5E3B" />
              </g>

              {/* NightBite Snack-Bag Mascot Relaxing */}
              <g className="vac-mascot-relax">
                {/* Pop Radiance Lines near Top-Right of Mascot */}
                <path d="M398 62 L412 52 M406 76 L422 73 M388 50 L394 36" stroke="#FAF7EE" strokeWidth="3.5" strokeLinecap="round" />

                {/* Arms Tucked Behind Head */}
                <path d="M270 100 Q242 94 252 120 Q262 128 282 122" fill="#EFE4CC" stroke="#C5B597" strokeWidth="2.5" />
                <path d="M362 96 Q390 90 384 116 Q374 126 352 120" fill="#EFE4CC" stroke="#C5B597" strokeWidth="2.5" />

                {/* Snack Bag Handles */}
                <path d="M312 64 C308 36, 344 34, 342 62" fill="none" stroke="#E5D9BF" strokeWidth="5.5" strokeLinecap="round" />
                <path d="M320 66 C318 42, 352 40, 350 66" fill="none" stroke="#FFFDF6" strokeWidth="5.5" strokeLinecap="round" />

                {/* Snack Bag Body */}
                <path
                  d="M282 70 L366 64 C372 64 376 69 375 76 L360 176 C359 183 353 188 346 188 L266 188 C259 188 254 182 256 175 L273 77 C274 72 278 70 282 70 Z"
                  fill="url(#bagCream)"
                  stroke="#CABBA0"
                  strokeWidth="2.5"
                />
                {/* Side Gusset Depth */}
                <path d="M366 64 L382 76 L368 178 L355 186 Z" fill="#D5C7AC" />

                {/* Cool Dark Sunglasses */}
                <path d="M276 92 L364 90 L374 96" stroke="#18181B" strokeWidth="4" strokeLinecap="round" />
                <rect x="282" y="84" width="36" height="24" rx="7" fill="#18181B" />
                <rect x="326" y="84" width="36" height="24" rx="7" fill="#18181B" />
                <line x1="316" y1="92" x2="328" y2="92" stroke="#18181B" strokeWidth="4" />
                {/* Sunglasses Shine */}
                <line x1="289" y1="90" x2="297" y2="101" stroke="#FFFFFF" strokeOpacity="0.38" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="333" y1="90" x2="341" y2="101" stroke="#FFFFFF" strokeOpacity="0.38" strokeWidth="2.5" strokeLinecap="round" />

                {/* Rosy Blush & Relaxed Smile */}
                <ellipse cx="288" cy="116" rx="6" ry="3" fill="#F87171" fillOpacity="0.45" />
                <ellipse cx="352" cy="116" rx="6" ry="3" fill="#F87171" fillOpacity="0.45" />
                <path d="M312 114 Q321 124 330 114" fill="none" stroke="#1F2937" strokeWidth="3.2" strokeLinecap="round" />

                {/* NightBite Crescent Chest Emblem */}
                <path
                  d="M326 134 C314 135 306 144 306 154 C306 165 315 173 326 173 C331 173 335 171 339 168 C332 169 325 164 323 156 C321 148 325 139 332 135 C330 134 328 134 326 134 Z"
                  fill="#0F5132"
                />
                <path d="M292 148 L302 148 M288 156 L300 156 M294 164 L303 164" stroke="#0F5132" strokeWidth="2.6" strokeLinecap="round" />

                {/* Legs & Green Sneakers Kicked Up */}
                <path d="M276 184 L262 204 L278 208 L294 186 Z" fill="#D5C7AC" />
                <path d="M318 184 L306 206 L322 209 L336 186 Z" fill="#D5C7AC" />
                {/* Left Sneaker */}
                <rect x="234" y="182" width="34" height="44" rx="14" transform="rotate(-12 251 204)" fill="#245B3B" stroke="#123622" strokeWidth="2.5" />
                <ellipse cx="249" cy="204" rx="11" ry="17" transform="rotate(-12 249 204)" fill="#EFE6D2" />
                {/* Right Sneaker */}
                <rect x="282" y="186" width="34" height="44" rx="14" transform="rotate(-8 299 208)" fill="#245B3B" stroke="#123622" strokeWidth="2.5" />
                <ellipse cx="297" cy="208" rx="11" ry="17" transform="rotate(-8 297 208)" fill="#EFE6D2" />
              </g>

              {/* NightBite Branded Suitcase on Right */}
              <g transform="translate(474 96)">
                {/* Extendable Handle */}
                <path d="M26 30 L26 2 Q26 -3 31 -3 L59 -3 Q64 -3 64 2 L64 30" fill="none" stroke="#18231D" strokeWidth="5" />
                <rect x="33" y="-7" width="24" height="8" rx="4" fill="#1F2937" />
                {/* Suitcase Body */}
                <rect x="4" y="28" width="84" height="114" rx="14" fill="url(#suitcaseGreen)" stroke="#0D2618" strokeWidth="3" />
                <line x1="20" y1="36" x2="20" y2="134" stroke="#367A54" strokeWidth="3" strokeOpacity="0.45" strokeLinecap="round" />
                <line x1="72" y1="36" x2="72" y2="134" stroke="#367A54" strokeWidth="3" strokeOpacity="0.45" strokeLinecap="round" />
                {/* NightBite Sticker Label */}
                <g transform="rotate(-8 46 68)">
                  <rect x="16" y="56" width="60" height="20" rx="4" fill="#F7F0DE" stroke="#143D22" strokeWidth="1.5" />
                  <text
                    x="46"
                    y="70"
                    textAnchor="middle"
                    fill="#143D22"
                    fontSize="11"
                    fontWeight="800"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    NightBite
                  </text>
                </g>
                {/* Crescent Sticker */}
                <circle cx="58" cy="100" r="14" fill="#0E2C1B" stroke="#E5DEC9" strokeWidth="1.5" />
                <path d="M60 91 C54 92 50 96 50 101 C50 106 54 110 60 110 C62 110 64 109 66 108 C61 108 58 105 58 100 C58 96 60 93 64 92 Z" fill="#F7F0DE" />
                {/* Suitcase Wheels */}
                <circle cx="18" cy="146" r="6" fill="#111827" />
                <circle cx="74" cy="146" r="6" fill="#111827" />
              </g>
            </svg>
          </div>
        </section>

        {/* Vacation Message Card */}
        <section className="vac-enter-card relative rounded-2xl border border-emerald-400/25 bg-[#082219]/90 px-5 py-6 text-center shadow-2xl backdrop-blur-md sm:px-8">
          <h1 className="vac-enter-title font-display text-2xl font-extrabold tracking-tight sm:text-3xl">
            <span className="text-[#FAF7EE]">We&apos;re on </span>
            <span className="text-[#9BE15D]">Vacation!</span>
            <span className="ml-1.5" aria-hidden="true">🌴</span>
          </h1>

          <p className="vac-enter-body mx-auto mt-3 max-w-md whitespace-pre-line text-sm leading-relaxed text-[#E7E3D4] sm:text-base">
            {trimmedVacMsg
              ? trimmedVacMsg
              : `NightBite (${activeStore.name}) is taking a short break and won't be taking orders for now. 😌`}
          </p>

          {/* Crescent Moon Divider */}
          <div className="vac-enter-body mx-auto my-5 flex max-w-xs items-center gap-3" aria-hidden="true">
            <div className="h-px flex-1 bg-gradient-to-r from-transparent via-emerald-300/35 to-emerald-300/60" />
            <span className="text-sm text-[#A7F3D0]">🌙</span>
            <div className="h-px flex-1 bg-gradient-to-l from-transparent via-emerald-300/35 to-emerald-300/60" />
          </div>

          {/* Return Badge (No fake countdown or date if unset) */}
          <div className="vac-enter-badge mx-auto inline-flex max-w-full items-center gap-3 rounded-2xl border border-amber-200/45 bg-[#0A2B20]/90 px-5 py-3 text-left shadow-inner">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-300/15 text-amber-200">
              <Calendar className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-[#FAF7EE]">
                We&apos;ll be back soon!
              </p>
              <p className="text-xs italic text-emerald-100/80">
                {formattedReturnLabel
                  ? `Expected return: ${formattedReturnLabel}`
                  : 'Stay tuned for updates :)'}
              </p>
            </div>
          </div>

          <p className="vac-enter-badge mt-4 font-display text-xs font-medium italic text-[#D9F99D]/90 sm:text-sm">
            Until then... keep snacking (when possible)! 😄
          </p>

          {hasActiveOrder && (
            <div className="mt-5 pt-4 border-t border-emerald-400/15">
              <button
                type="button"
                onClick={onViewOrders}
                className="inline-flex h-10 w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-[#FAF7EE] px-4 text-xs font-bold text-[#0B3B28] shadow-sm transition-transform hover:scale-[1.01] active:scale-[0.99]"
              >
                <ReceiptText className="h-4 w-4" aria-hidden="true" />
                <span>View Active Order</span>
              </button>
            </div>
          )}
        </section>

        {/* Customer Product Suggestion Box */}
        <section
          aria-labelledby="suggestion-box-title"
          className="vac-enter-suggestions rounded-2xl border border-emerald-300/25 bg-gradient-to-b from-[#0B2C21]/95 to-[#072018]/95 p-5 shadow-2xl backdrop-blur-md sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="suggestion-box-title"
                className="font-display text-base font-extrabold tracking-wide text-[#FAF7EE] sm:text-lg"
              >
                💌 HELP US PLAN THE NEXT MENU!
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-emerald-100/80">
                Suggest snacks, chocolates, noodles, or cold drinks you&apos;d love to see in {activeStore.name} when we return.
              </p>
            </div>
            <span className="hidden sm:inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-300/30 bg-amber-300/15 text-amber-200">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>

          {lastSubmitted ? (
            <div className="vac-success-pop mt-5 rounded-xl border border-emerald-300/35 bg-emerald-500/15 p-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-400/25 text-emerald-200">
                <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
              </div>
              <h3 className="mt-3 font-display text-lg font-bold text-[#FAF7EE]">
                Suggestion received! 💚
              </h3>
              <p className="mt-1 text-xs text-emerald-100/85">
                Thanks! We&apos;ve noted{' '}
                <span className="font-semibold text-white">{lastSubmitted.product_name}</span>{' '}
                {lastSubmitted.category ? `(${lastSubmitted.category})` : ''} for {activeStore.name}.
              </p>
              <button
                type="button"
                onClick={() => {
                  setLastSubmitted(null);
                  setSubmitError(null);
                }}
                className="mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-emerald-300/35 bg-[#0D3829] px-4 text-xs font-semibold text-[#FAF7EE] transition-all hover:bg-[#124936] active:scale-[0.98]"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-200" aria-hidden="true" />
                <span>Suggest Another Product</span>
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitSuggestion(e)} className="mt-4 space-y-3.5" noValidate>
              {submitError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-300/40 bg-red-950/60 p-3 text-xs text-red-100"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-300" aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="suggestion-product-name"
                    className="block text-xs font-semibold text-emerald-100"
                  >
                    Product Name <span className="text-amber-300">*</span>
                  </label>
                  <span className="text-[10px] text-emerald-200/60 tabular-nums">
                    {productName.trim().length}/100
                  </span>
                </div>
                <input
                  id="suggestion-product-name"
                  type="text"
                  required
                  maxLength={100}
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="e.g. Doritos, Dairy Milk, Maggi..."
                  className="mt-1.5 h-11 w-full rounded-xl border border-emerald-300/25 bg-[#051811] px-3.5 text-sm text-[#FAF7EE] placeholder:text-emerald-200/40 transition-all focus:border-[#9BE15D] focus:outline-none focus:ring-2 focus:ring-[#9BE15D]/25"
                />
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="suggestion-category"
                    className="block text-xs font-semibold text-emerald-100"
                  >
                    Category <span className="font-normal text-emerald-200/60">(Optional)</span>
                  </label>
                  <select
                    id="suggestion-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1.5 h-11 w-full rounded-xl border border-emerald-300/25 bg-[#051811] px-3 text-sm text-[#FAF7EE] transition-all focus:border-[#9BE15D] focus:outline-none focus:ring-2 focus:ring-[#9BE15D]/25"
                  >
                    <option value="">Select category (optional)</option>
                    {SUGGESTION_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="suggestion-details"
                      className="block text-xs font-semibold text-emerald-100"
                    >
                      Additional Details <span className="font-normal text-emerald-200/60">(Optional)</span>
                    </label>
                    <span className="text-[10px] text-emerald-200/60 tabular-nums">
                      {additionalDetails.trim().length}/300
                    </span>
                  </div>
                  <input
                    id="suggestion-details"
                    type="text"
                    maxLength={300}
                    value={additionalDetails}
                    onChange={(e) => setAdditionalDetails(e.target.value)}
                    placeholder="Any particular flavour, size or variant?"
                    className="mt-1.5 h-11 w-full rounded-xl border border-emerald-300/25 bg-[#051811] px-3.5 text-sm text-[#FAF7EE] placeholder:text-emerald-200/40 transition-all focus:border-[#9BE15D] focus:outline-none focus:ring-2 focus:ring-[#9BE15D]/25"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="group relative inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#86EFAC] via-[#A3E635] to-[#FDE047] px-5 font-display text-xs font-extrabold tracking-wider text-[#062418] shadow-lg shadow-emerald-950/50 transition-all hover:-translate-y-0.5 hover:brightness-105 active:translate-y-0 active:scale-[0.99] disabled:opacity-60 disabled:hover:translate-y-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>SENDING...</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    <span>SEND SUGGESTION ✨</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* Customer's Recent Suggestions */}
          {mySuggestions.length > 0 && (
            <div className="mt-5 border-t border-emerald-400/15 pt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-200/70">
                Your Suggestions for {activeStore.name} ({mySuggestions.length})
              </p>
              <ul className="mt-2.5 space-y-2">
                {mySuggestions.slice(0, 5).map((item) => {
                  const statusMeta = SUGGESTION_STATUS_META[item.status] ?? SUGGESTION_STATUS_META.NEW;
                  return (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-emerald-300/15 bg-[#061D15]/80 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#FAF7EE] break-words">
                          {item.product_name}
                          {item.category && (
                            <span className="ml-1.5 font-normal text-emerald-200/70">
                              · {item.category}
                            </span>
                          )}
                        </p>
                        {item.additional_details && (
                          <p className="mt-0.5 text-[11px] text-emerald-100/70 break-words">
                            {item.additional_details}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      </main>

      {/* Subtle Night Hostel Silhouette along Horizon */}
      <div
        className="pointer-events-none fixed bottom-14 inset-x-0 z-0 opacity-35"
        aria-hidden="true"
      >
        <svg viewBox="0 0 800 56" className="w-full h-10 sm:h-14" preserveAspectRatio="none">
          <path
            d="M0 56 L0 26 L45 26 L45 14 L82 14 L82 28 L135 28 L135 18 L185 18 L185 32 L255 32 L255 20 L310 20 L310 30 L380 30 L380 12 L422 12 L422 28 L510 28 L510 16 L565 16 L565 30 L640 30 L640 14 L710 14 L710 26 L760 26 L760 18 L800 18 L800 56 Z"
            fill="#020B08"
          />
          <rect x="56" y="22" width="5" height="6" fill="#FDE68A" fillOpacity="0.65" />
          <rect x="67" y="22" width="5" height="6" fill="#FDE68A" fillOpacity="0.4" />
          <rect x="148" y="26" width="5" height="6" fill="#FDE68A" fillOpacity="0.55" />
          <rect x="392" y="20" width="6" height="7" fill="#FDE68A" fillOpacity="0.65" />
          <rect x="524" y="24" width="6" height="6" fill="#FDE68A" fillOpacity="0.5" />
          <rect x="655" y="22" width="6" height="6" fill="#FDE68A" fillOpacity="0.7" />
          <rect x="670" y="22" width="6" height="6" fill="#FDE68A" fillOpacity="0.45" />
        </svg>
      </div>
    </div>
  );
}
