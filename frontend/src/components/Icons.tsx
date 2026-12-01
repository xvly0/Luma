import React from 'react';
import { Star } from 'lucide-react';

export function RatingStarIcon({ size = 12 }: { size?: number }) {
  return (
    <Star
      size={size}
      fill="currentColor"
      strokeWidth={1.75}
      className="ratingStarIcon"
      aria-hidden="true"
    />
  );
}

export function VelaLogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lumaRibV" x1="36" y1="22" x2="56" y2="94" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF3642" />
          <stop offset="1" stopColor="#B80610" />
        </linearGradient>
        <linearGradient id="lumaRibH" x1="36" y1="84" x2="90" y2="84" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E50914" />
          <stop offset="1" stopColor="#FF4D58" />
        </linearGradient>
      </defs>
      <rect width="120" height="120" rx="28" fill="#090A0D" />
      <rect x="0.75" y="0.75" width="118.5" height="118.5" rx="27.25" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="1.5" />
      <path d="M35 26C35 23.79 36.79 22 39 22H51C53.21 22 55 23.79 55 26V92C55 94.21 53.21 96 51 96H39C36.79 96 35 94.21 35 92V26Z" fill="url(#lumaRibV)" />
      <path d="M35 80C35 76.6863 37.6863 74 41 74H84C87.3137 74 90 76.6863 90 80V90C90 93.3137 87.3137 96 84 96H41C37.6863 96 35 93.3137 35 90V80Z" fill="url(#lumaRibH)" />
      <path d="M35 74H55V96H41C37.6863 96 35 93.3137 35 90V74Z" fill="#000000" fillOpacity="0.18" />
      <path d="M35 74L55 96H41C37.6863 96 35 93.3137 35 90V74Z" fill="#FFFFFF" fillOpacity="0.14" />
    </svg>
  );
}

export function PlaySolidIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6.8 3.65C5.93 3.14 4.85 3.77 4.85 4.78V19.22C4.85 20.23 5.93 20.86 6.8 20.35L19.15 13.13C20.02 12.62 20.02 11.38 19.15 10.87L6.8 3.65Z" />
    </svg>
  );
}

export function HomeCustomIcon({ active, size = 20 }: { active: boolean; size?: number }) {
  return active ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M11.34 2.75a1.1 1.1 0 0 1 1.32 0l8 6.1a1.1 1.1 0 0 1 .43.87v9.78A1.5 1.5 0 0 1 19.6 21h-4.6a1 1 0 0 1-1-1v-4.5a2 2 0 1 0-4 0V20a1 1 0 0 1-1 1H4.4a1.5 1.5 0 0 1-1.5-1.5V9.72c0-.34.16-.67.43-.87l8-6.1Z" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10.2 12 3l9 7.2V19.5A1.5 1.5 0 0 1 19.5 21h-15A1.5 1.5 0 0 1 3 19.5v-9.3Z" />
      <path d="M9.5 21v-6a2.5 2.5 0 0 1 5 0v6" />
    </svg>
  );
}

export function NewsGridIcon({ active, size = 20 }: { active: boolean; size?: number }) {
  return active ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="2.4" />
      <rect x="13" y="3" width="8" height="8" rx="2.4" />
      <rect x="3" y="13" width="8" height="8" rx="2.4" />
      <rect x="13" y="13" width="8" height="8" rx="2.4" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </svg>
  );
}

export function ExploreCustomIcon({ active, size = 20 }: { active: boolean; size?: number }) {
  return active ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.25a9.75 9.75 0 1 0 9.75 9.75A9.76 9.76 0 0 0 12 2.25Zm4.17 6.32-1.85 5.14a1.5 1.5 0 0 1-.91.91l-5.14 1.85a.55.55 0 0 1-.71-.71l1.85-5.14a1.5 1.5 0 0 1 .91-.91l5.14-1.85a.55.55 0 0 1 .71.71Z" />
      <circle cx="12" cy="12" r="1.45" fill="#0B0C10" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
    </svg>
  );
}

export function LibraryCustomIcon({ active, size = 20 }: { active: boolean; size?: number }) {
  return active ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6.5 3A2.5 2.5 0 0 0 4 5.5v15.22a.78.78 0 0 0 1.24.63L12 16.4l6.76 4.95a.78.78 0 0 0 1.24-.63V5.5A2.5 2.5 0 0 0 17.5 3h-11Z" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 4h13A1.5 1.5 0 0 1 20 5.5v15l-8-5.6-8 5.6v-15A1.5 1.5 0 0 1 5.5 4Z" />
    </svg>
  );
}
