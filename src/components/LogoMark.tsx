import { useId } from "react";

/**
 * The maNOWj GeoIntel mark: a map pin with a clock face, for the NOW in
 * maNOWj - where you are, and what is there now. Option A of the four drawn
 * on 17 December 2026, in since 18 December.
 *
 * The same drawing as public/icons/mark.svg (the browser-tab and home-screen
 * icon), inline so it is crisp at any size and needs no extra request; a unit
 * test keeps the two equal. Decorative: the wordmark beside it carries the name.
 */
export function LogoMark({ size = 36 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`tile-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6d5bff" />
          <stop offset="1" stopColor="#3a2bb8" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#tile-${id})`} />
      <path
        d="M256 80C164 80 100 148 100 236c0 100 106 176 156 220 50-44 156-120 156-220 0-88-64-156-156-156Z"
        fill="#ffffff"
      />
      <circle cx="256" cy="232" r="86" fill="#4f3fe0" />
      <path d="M256 232V170" stroke="#ffffff" strokeWidth="22" strokeLinecap="round" />
      <path d="M256 232l44 30" stroke="#2dd4bf" strokeWidth="22" strokeLinecap="round" />
      <circle cx="256" cy="232" r="16" fill="#ffffff" />
    </svg>
  );
}
