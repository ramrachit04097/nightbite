export const NIGHTBITE_LOGO_SRC =
  '/assets/aistudio/file_00000000c170821099e3a7dc147b2415_c613a0ac.png';

interface NightBiteLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
}

export function NightBiteLogo({ size = 'md', showText = true }: NightBiteLogoProps) {
  const dims = size === 'lg' ? 'w-12 h-12' : size === 'sm' ? 'w-8 h-8' : 'w-9 h-9';
  const textClass =
    size === 'lg'
      ? 'text-2xl font-bold tracking-tight'
      : size === 'sm'
        ? 'text-base font-bold tracking-tight'
        : 'text-lg font-bold tracking-tight';

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
      <img
        src={NIGHTBITE_LOGO_SRC}
        alt={showText ? '' : 'NightBite'}
        aria-hidden={showText ? true : undefined}
        className={`${dims} shrink-0 object-contain select-none`}
      />
      {showText && (
        <span className={`font-display text-neutral-900 ${textClass}`}>NightBite</span>
      )}
    </span>
  );
}
