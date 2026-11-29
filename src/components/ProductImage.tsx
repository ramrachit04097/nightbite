import { useState } from 'react';
import { Package } from 'lucide-react';
import { sanitizeImageUrl } from '../utils/format';

interface ProductImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  compact?: boolean;
}

export function ProductImage({ src, alt, className = '', compact = false }: ProductImageProps) {
  const [hasError, setHasError] = useState(false);
  const safeSrc = sanitizeImageUrl(src);

  if (!safeSrc || hasError) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-neutral-100 text-neutral-400 select-none ${className}`}
        role="img"
        aria-label={alt}
      >
        <Package className={compact ? 'w-5 h-5' : 'w-8 h-8'} strokeWidth={1.6} />
        {!compact && (
          <span className="mt-1.5 px-2 text-[11px] font-medium text-neutral-500 text-center line-clamp-1">
            {alt}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setHasError(true)}
      className={`object-contain p-2 bg-neutral-50 ${className}`}
    />
  );
}
