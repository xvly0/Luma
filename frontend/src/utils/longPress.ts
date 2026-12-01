import type React from 'react';

const HOLD_DELAY_MS = 420;
const MOVE_CANCEL_PX = 10;

let activeTimer: number | null = null;
let startX = 0;
let startY = 0;
let lastTriggeredAt = 0;

function clearActiveTimer() {
  if (activeTimer !== null) {
    window.clearTimeout(activeTimer);
    activeTimer = null;
  }
}

export function makeLongPressProps(
  onLongPress: (() => void) | undefined,
  onClick: () => void
): {
  onPointerDown?: (e: React.PointerEvent) => void;
  onPointerMove?: (e: React.PointerEvent) => void;
  onPointerUp?: () => void;
  onPointerCancel?: () => void;
  onPointerLeave?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onClick: (e: React.MouseEvent) => void;
} {
  if (!onLongPress) {
    return {
      onClick: () => onClick(),
    };
  }

  return {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearActiveTimer();
      startX = e.clientX;
      startY = e.clientY;

      activeTimer = window.setTimeout(() => {
        activeTimer = null;
        lastTriggeredAt = performance.now();
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(14);
          }
        } catch {
        }
        onLongPress();
      }, HOLD_DELAY_MS);
    },
    onPointerMove: (e) => {
      if (activeTimer === null) return;
      const dx = Math.abs(e.clientX - startX);
      const dy = Math.abs(e.clientY - startY);
      if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
        clearActiveTimer();
      }
    },
    onPointerUp: () => {
      clearActiveTimer();
    },
    onPointerCancel: () => {
      clearActiveTimer();
    },
    onPointerLeave: () => {
      clearActiveTimer();
    },
    onContextMenu: (e) => {
      e.preventDefault();
      clearActiveTimer();
      if (performance.now() - lastTriggeredAt > 300) {
        lastTriggeredAt = performance.now();
        onLongPress();
      }
    },
    onClick: (e) => {
      if (performance.now() - lastTriggeredAt < 500) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onClick();
    },
  };
}
