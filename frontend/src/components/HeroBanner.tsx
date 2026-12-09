import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Info, Plus } from 'lucide-react';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { LiquidButton } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import type { MediaItem } from '../types';

interface HeroBannerProps {
  items: MediaItem[];
  savedIds: Set<number>;
  autoplay?: boolean;
  onPlay: (item: MediaItem) => void;
  onOpenDetail: (item: MediaItem) => void;
  onToggleSave: (item: MediaItem) => void;
}

const SLIDE_DURATION_MS = 8500;

const heroBackdropVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir * 24,
    scale: 1.035,
  }),
  center: {
    opacity: 1,
    x: 0,
    scale: 1,
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir * -16,
    scale: 1.01,
  }),
};

const heroTextVariants = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir * 18,
  }),
  center: {
    opacity: 1,
    x: 0,
    transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir * -14,
    transition: { duration: 0.16, ease: [0.4, 0, 1, 1] as const },
  }),
};

export const HeroBanner = React.memo(function HeroBanner({
  items,
  savedIds,
  autoplay = true,
  onPlay,
  onOpenDetail,
  onToggleSave,
}: HeroBannerProps) {
  const lg = useMobileLiquidGlass();
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [hoverPaused, setHoverPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const remainingMsRef = useRef<number>(SLIDE_DURATION_MS);
  const timerStartedAtRef = useRef<number | null>(null);

  useEffect(() => {
    setIndex(0);
    setDirection(1);
    remainingMsRef.current = SLIDE_DURATION_MS;
    timerStartedAtRef.current = null;
  }, [items]);

  useEffect(() => {
    remainingMsRef.current = SLIDE_DURATION_MS;
    timerStartedAtRef.current = null;
  }, [index, autoplay]);

  useEffect(() => {
    if (!autoplay || hoverPaused || items.length <= 1) return;
    const waitMs = Math.max(50, remainingMsRef.current);
    timerStartedAtRef.current = performance.now();
    const timer = window.setTimeout(() => {
      timerStartedAtRef.current = null;
      remainingMsRef.current = SLIDE_DURATION_MS;
      setDirection(1);
      setIndex((prev) => (prev + 1) % items.length);
    }, waitMs);
    return () => {
      window.clearTimeout(timer);
      if (timerStartedAtRef.current !== null) {
        const elapsed = performance.now() - timerStartedAtRef.current;
        remainingMsRef.current = Math.max(50, remainingMsRef.current - elapsed);
        timerStartedAtRef.current = null;
      }
    };
  }, [autoplay, hoverPaused, items.length, index]);

  const goTo = (nextIdx: number, dirOverride?: 1 | -1) => {
    if (items.length <= 1) return;
    const wrapped = (nextIdx + items.length) % items.length;
    if (wrapped === index) return;
    setDirection(dirOverride ?? (wrapped > index ? 1 : -1));
    setIndex(wrapped);
  };

  const current = items[index] || items[0];
  const saved = current ? savedIds.has(current.id) : false;
  const landscapeImg = current ? current.backdrop || current.cover || current.poster : '';

  return (
    <section
      className="heroSection"
      aria-label={current ? 'In evidenza' : 'Caricamento in evidenza'}
      aria-busy={!current}
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null || items.length <= 1) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const delta = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) > 48) {
          goTo(delta < 0 ? index + 1 : index - 1, delta < 0 ? 1 : -1);
        }
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {!current ? (
          <motion.div
            key="hero-skeleton"
            className="heroSkeletonLayer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.18, ease: 'easeOut' } }}
            transition={{ duration: 0.24 }}
          >
            <div className="heroBackdropWrap skeleton" />
            <div className="heroVignette" />
            <div className="heroContent">
              <div className="heroCopyStage">
                <div className="heroCopyBlock">
                  <div className="heroSkeletonMetaRow">
                    <div className="skeleton" style={{ height: 22, width: 64, borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 14, width: 38, borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 14, width: 44, borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 14, width: 84, borderRadius: 6 }} />
                  </div>
                  <div
                    className="skeleton"
                    style={{ height: 32, width: '70%', maxWidth: 320, borderRadius: 9 }}
                  />
                  <div
                    className="skeleton"
                    style={{ height: 14, width: '92%', maxWidth: 440, borderRadius: 6 }}
                  />
                  <div
                    className="skeleton"
                    style={{ height: 14, width: '68%', maxWidth: 340, borderRadius: 6 }}
                  />
                </div>
              </div>
              <div className="heroSkeletonActions">
                <div className="skeleton" style={{ height: 46, flex: '1 1 0', maxWidth: 168, borderRadius: 14 }} />
                <div className="skeleton" style={{ height: 46, width: 112, borderRadius: 14 }} />
                <div className="skeleton" style={{ height: 46, width: 46, borderRadius: 14 }} />
              </div>
              <div className="heroSkeletonDots">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="skeleton"
                    style={{ height: 4, width: i === 0 ? 32 : 16, borderRadius: 999 }}
                  />
                ))}
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="hero-live"
            className="heroSkeletonLayer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.16 } }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <AnimatePresence mode="sync" initial={false} custom={direction}>
              <motion.div
                key={current.id}
                custom={direction}
                variants={heroBackdropVariants}
                className="heroBackdropWrap"
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.68, ease: [0.22, 1, 0.36, 1] }}
              >
                {landscapeImg && (
                  <img
                    src={landscapeImg}
                    alt=""
                    className="heroBackdropImg"
                    fetchPriority="high"
                  />
                )}
              </motion.div>
            </AnimatePresence>

            <div className="heroVignette" />

      <div className="heroContent">
        <div className="heroCopyStage">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={current.id}
              custom={direction}
              variants={heroTextVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="heroCopyBlock"
            >
              <div className="heroMetaRow">
                <span className="heroTypeTag">{current.type === 'tv' ? 'Serie TV' : 'Film'}</span>
                {current.year && <span>{current.year}</span>}
                {current.type === 'tv' && current.seasonsCount > 0 && (
                  <span>
                    {current.seasonsCount === 1 ? '1 stag.' : `${current.seasonsCount} stag.`}
                  </span>
                )}
                {current.score && (
                  <>
                    {(current.year || (current.type === 'tv' && current.seasonsCount > 0)) && (
                      <span className="heroMetaSep" aria-hidden="true">
                        •
                      </span>
                    )}
                    <span className="heroScoreText">
                      <RatingStarIcon size={12} />
                      <span>{current.score}</span>
                    </span>
                  </>
                )}
                {current.genres.slice(0, 2).map((g) => (
                  <span key={g} className="heroGenreDot">· {g}</span>
                ))}
              </div>

              <h1 className="heroTitle">{current.name}</h1>

              {current.plot && <p className="heroPlot">{current.plot}</p>}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className={`heroActions${lg.enabled ? ' isLiquidGlass' : ''}`}>
          {lg.enabled ? (
            <>
              <LiquidButton
                variant="tinted"
                tint={lg.primaryTint}
                theme="dark"
                shape="capsule"
                size="md"
                blur={0}
                refractionHeight={0}
                refractionAmount={0}
                vibrancy={false}
                highlight={{
                  style: 'default',
                  width: 0.65,
                  blurRadius: 0.25,
                  alpha: 0.44,
                  angle: 45,
                  falloff: 1.1,
                }}
                disableSvgFilter
                className="lumaHeroPlayBtn"
                style={{ color: lg.primaryTintText }}
                onClick={() => onPlay(current)}
                icon={<PlaySolidIcon size={18} />}
              >
                <span>Riproduci</span>
              </LiquidButton>

              <LiquidButton
                variant="regular"
                theme="dark"
                shape="capsule"
                size="md"
                blur={0}
                refractionHeight={0}
                refractionAmount={0}
                vibrancy={false}
                surfaceColor={`rgba(255, 255, 255, ${Math.max(0.11, lg.surfaceOpacity * 0.95).toFixed(3)})`}
                highlight={{
                  style: 'default',
                  width: 0.65,
                  blurRadius: 0.25,
                  alpha: 0.36,
                  angle: 45,
                  falloff: 1.15,
                }}
                disableSvgFilter
                className="lumaHeroDetailBtn"
                onClick={() => onOpenDetail(current)}
                icon={<Info size={17} />}
              >
                <span>Dettagli</span>
              </LiquidButton>

              <LiquidButton
                variant={saved ? 'tinted' : 'regular'}
                tint={saved ? lg.savedTint : undefined}
                theme="dark"
                shape="circle"
                size="md"
                blur={0}
                refractionHeight={0}
                refractionAmount={0}
                vibrancy={false}
                surfaceColor={
                  saved
                    ? undefined
                    : `rgba(255, 255, 255, ${Math.max(0.11, lg.surfaceOpacity * 0.95).toFixed(3)})`
                }
                highlight={{
                  style: 'default',
                  width: 0.65,
                  blurRadius: 0.25,
                  alpha: saved ? 0.42 : 0.36,
                  angle: 45,
                  falloff: 1.15,
                }}
                disableSvgFilter
                className={`lumaHeroSaveBtn${saved ? ' isSaved' : ''}`}
                aria-label={saved ? 'Rimuovi dalla lista' : 'Aggiungi alla lista'}
                title={saved ? 'Nella tua lista' : 'Aggiungi alla lista'}
                onClick={() => onToggleSave(current)}
                icon={
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={saved ? 'saved' : 'unsaved'}
                      initial={{ scale: 0.55, opacity: 0, rotate: -20 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={{ scale: 0.55, opacity: 0, rotate: 20 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      style={{ display: 'inline-flex' }}
                    >
                      {saved ? <Check size={19} /> : <Plus size={19} />}
                    </motion.span>
                  </AnimatePresence>
                }
              />
            </>
          ) : (
            <>
              <button
                type="button"
                className="btnPrimaryWhite heroPrimaryBtn tapScaleBtn"
                onClick={() => onPlay(current)}
              >
                <PlaySolidIcon size={19} />
                <span>Riproduci</span>
              </button>
              <button
                type="button"
                className="btnGlass heroDetailBtn tapScaleBtn"
                onClick={() => onOpenDetail(current)}
              >
                <Info size={18} />
                <span>Dettagli</span>
              </button>
              <button
                type="button"
                className={`btnGlass btnGlassIcon tapScaleBtn${saved ? ' isSaved' : ''}`}
                aria-label={saved ? 'Rimuovi dalla lista' : 'Aggiungi alla lista'}
                title={saved ? 'Nella tua lista' : 'Aggiungi alla lista'}
                onClick={() => onToggleSave(current)}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={saved ? 'saved' : 'unsaved'}
                    initial={{ scale: 0.55, opacity: 0, rotate: -20 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={{ scale: 0.55, opacity: 0, rotate: 20 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    style={{ display: 'inline-flex' }}
                  >
                    {saved ? <Check size={19} /> : <Plus size={19} />}
                  </motion.span>
                </AnimatePresence>
              </button>
            </>
          )}
        </div>

        {items.length > 1 && (
          <div className="heroDots" role="tablist" aria-label="Scegli titolo in evidenza">
            {items.map((it, i) => {
              const active = i === index;
              return (
                <button
                  key={it.id}
                  type="button"
                  className={`heroDot${active ? ' active' : ''}`}
                  aria-label={`Mostra ${it.name}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => goTo(i)}
                >
                  <AnimatePresence initial={false}>
                    {active && (
                      <motion.span
                        key={`fill-${it.id}-${index}-${autoplay ? 'auto' : 'static'}`}
                        className="heroDotFillWrap"
                        initial={{ opacity: 0 }}
                        animate={{
                          opacity: 1,
                          transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                        }}
                        exit={{
                          opacity: 0,
                          transition: { duration: 0.36, ease: [0.22, 1, 0.36, 1] },
                        }}
                      >
                        <span
                          className={`heroDotFill${autoplay ? ' isRunning' : ''}${hoverPaused ? ' isPaused' : ''}`}
                          style={
                            autoplay
                              ? ({ '--hero-slide-ms': `${SLIDE_DURATION_MS}ms` } as React.CSSProperties)
                              : undefined
                          }
                        />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </button>
              );
            })}
          </div>
            )}
          </div>
        </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
});
