import React, { useEffect, useRef } from 'react';
import {
  createMultiRidgeHolidaySnow,
  isChristmasSeason,
  type HolidaySnowController,
} from './holidayEffects';
import '../styles/christmas.css';

export const CHRISTMAS_ENABLED = isChristmasSeason();

function readReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.reducedMotion === 'true') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

interface WatchPartyChristmasSnowProps {
  active: boolean;
  barRef: React.RefObject<HTMLFormElement | null>;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  sendBtnRef: React.RefObject<HTMLButtonElement | null>;
  textLength: number;
}

export function WatchPartyChristmasSnow({
  active,
  barRef,
  inputRef,
  sendBtnRef,
  textLength,
}: WatchPartyChristmasSnowProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctrlRef = useRef<HolidaySnowController | null>(null);
  const latestLenRef = useRef(textLength);
  latestLenRef.current = textLength;

  useEffect(() => {
    if (!CHRISTMAS_ENABLED || !active) return;
    const barEl = barRef.current;
    const overlayEl = overlayRef.current;
    const canvasEl = canvasRef.current;
    const inputEl = inputRef.current;
    const sendBtnEl = sendBtnRef.current;
    if (!barEl || !overlayEl || !canvasEl || !inputEl || !sendBtnEl) return;

    const ctrl = createMultiRidgeHolidaySnow({
      barEl,
      overlayEl,
      canvasEl,
      inputEl,
      sendBtnEl,
      initialTextLength: latestLenRef.current,
      reducedMotion: readReducedMotion(),
    });
    ctrlRef.current = ctrl;

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => ctrl.setReducedMotion(readReducedMotion());
    mq?.addEventListener?.('change', onMotionChange);

    const mo = new MutationObserver(onMotionChange);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-reduced-motion'],
    });

    return () => {
      mq?.removeEventListener?.('change', onMotionChange);
      mo.disconnect();
      ctrl.destroy();
      ctrlRef.current = null;
    };
  }, [active, barRef, inputRef, sendBtnRef]);

  useEffect(() => {
    ctrlRef.current?.setTextLength(textLength);
  }, [textLength]);

  if (!CHRISTMAS_ENABLED || !active) return null;

  return (
    <div ref={overlayRef} className="christmasSnowOverlay" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
