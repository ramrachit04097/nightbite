interface NightBiteLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export function NightBiteLogo({ size = 'md' }: NightBiteLogoProps) {
  const dims = size === 'lg' ? 'w-11 h-11' : size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const textClass =
    size === 'lg'
      ? 'text-2xl font-bold tracking-tight'
      : size === 'sm'
        ? 'text-base font-bold tracking-tight'
        : 'text-lg font-bold tracking-tight';

  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${dims} shrink-0`}
        aria-hidden="true"
      >
        <rect width="36" height="36" rx="8" fill="#0F5132" />
        <path
          d="M21.5 9.5C16.25 9.5 12 13.75 12 19C12 24.25 16.25 28.5 21.5 28.5C23.4 28.5 25.15 27.95 26.6 27C22.4 26.45 19.2 23.05 19.2 19C19.2 14.95 22.4 11.55 26.6 11C25.15 10.05 23.4 9.5 21.5 9.5Z"
          fill="#FFFFFF"
        />
        <circle cx="24.5" cy="19" r="2.2" fill="#A7F3D0" />
      </svg>
      <span className={`font-display text-neutral-900 ${textClass}`}>NightBite</span>
    </span>
  );
}
