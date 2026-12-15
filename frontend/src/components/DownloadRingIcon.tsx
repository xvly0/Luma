import React from 'react';
import { Check, Download, RotateCw, Square } from 'lucide-react';
import type { DownloadStatus } from '../utils/downloads';

interface DownloadRingIconProps {
  status?: DownloadStatus | 'idle';
  progress?: number; // 0..100
  size?: number;
  hideIdleRing?: boolean;
}

/**
 * Refined single-ring Netflix-style circular download indicator:
 * - idle: whisper-thin hairline circle + crisp download arrow (or bare icon when hideIdleRing is true)
 * - queued / resolving: rotating accent arc around a centered stop square
 * - downloading: deterministic 0..100% progress arc around a centered stop square
 * - completed: sleek emerald ring + checkmark
 * - error: subtle rose ring + retry icon
 */
export function DownloadRingIcon({
  status = 'idle',
  progress = 0,
  size = 26,
  hideIdleRing = false,
}: DownloadRingIconProps) {
  const stroke = size <= 20 ? 1.65 : 1.8;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, progress));
  const offset = circumference * (1 - clamped / 100);
  const iconSize = Math.max(10, Math.round(size * 0.46));

  if (status === 'completed') {
    return (
      <span
        className="dlRingWrap isCompleted"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="dlRingSvg">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="rgba(16, 185, 129, 0.16)"
            stroke="#34d399"
            strokeWidth={stroke}
          />
        </svg>
        <Check size={Math.max(10, Math.round(size * 0.48))} strokeWidth={2.5} className="dlRingCenterIcon" />
      </span>
    );
  }

  if (status === 'queued' || status === 'resolving') {
    return (
      <span
        className="dlRingWrap isSpinning"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="dlRingSvg dlRingIndet">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(255, 255, 255, 0.15)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--accent-red)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(circumference * 0.3).toFixed(2)} ${circumference.toFixed(2)}`}
          />
        </svg>
        <Square
          size={Math.max(6, Math.round(size * 0.26))}
          fill="currentColor"
          strokeWidth={0}
          className="dlRingCenterIcon"
        />
      </span>
    );
  }

  if (status === 'downloading') {
    return (
      <span
        className="dlRingWrap isDownloading"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="dlRingSvg">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(255, 255, 255, 0.15)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--accent-red)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: 'stroke-dashoffset 220ms linear' }}
          />
        </svg>
        <Square
          size={Math.max(6, Math.round(size * 0.26))}
          fill="currentColor"
          strokeWidth={0}
          className="dlRingCenterIcon"
        />
      </span>
    );
  }

  if (status === 'error') {
    return (
      <span
        className="dlRingWrap isError"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="dlRingSvg">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="rgba(248, 113, 113, 0.14)"
            stroke="#f87171"
            strokeWidth={stroke}
          />
        </svg>
        <RotateCw size={iconSize} strokeWidth={2.2} className="dlRingCenterIcon" />
      </span>
    );
  }

  if (hideIdleRing) {
    return (
      <span
        className="dlRingWrap isIdleBare"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <Download size={Math.max(16, size - 2)} strokeWidth={2.05} className="dlRingCenterIcon" />
      </span>
    );
  }

  return (
    <span
      className="dlRingWrap isIdle"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="dlRingSvg">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="rgba(255, 255, 255, 0.035)"
          stroke="rgba(255, 255, 255, 0.22)"
          strokeWidth={1.35}
        />
      </svg>
      <Download size={iconSize} strokeWidth={2} className="dlRingCenterIcon" />
    </span>
  );
}
