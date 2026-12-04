import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { makeLongPressProps } from '../utils/longPress';
import type { CarouselVariant, MediaItem, WatchProgressItem } from '../types';

interface MediaCarouselProps {
  title: string;
  subtitle?: string;
  items: MediaItem[];
  variant?: CarouselVariant;
  showRatings?: boolean;
  onSelect: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
}

export const MediaCarousel = React.memo(function MediaCarousel({
  title,
  subtitle,
  items,
  variant = 'poster',
  showRatings = true,
  onSelect,
  onLongPress,
}: MediaCarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const syncScrollEdges = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    syncScrollEdges();
    el.addEventListener('scroll', syncScrollEdges, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncScrollEdges);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', syncScrollEdges);
      ro?.disconnect();
    };
  }, [items.length, syncScrollEdges]);

  if (!items.length) return null;

  const displayItems = variant === 'ranked' ? items.slice(0, 10) : items;

  const scrollByDir = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(260, Math.round(el.clientWidth * 0.78));
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * step, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <section className="carouselSection" aria-roledescription="carousel" aria-label={title}>
      <div className="rowHeader">
        <div className="rowTitleBlock">
          <h2 className="rowTitle">{title}</h2>
          {subtitle && <span className="rowSubtitle">{subtitle}</span>}
        </div>
        <div className="rowNavBtns">
          <button
            type="button"
            className="rowNavBtn tapScaleBtn"
            aria-label={`Scorri indietro ${title}`}
            disabled={!canScrollLeft}
            onClick={() => scrollByDir(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="rowNavBtn tapScaleBtn"
            aria-label={`Scorri avanti ${title}`}
            disabled={!canScrollRight}
            onClick={() => scrollByDir(1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div
        className={`carouselTrack variant-${variant}`}
        ref={trackRef}
        role="group"
        aria-label={`Titoli: ${title}`}
      >
        {displayItems.map((item, idx) => {
          if (variant === 'featured') {
            const thumb = item.cover || item.backdrop || item.poster;
            return (
              <button
                key={item.id}
                type="button"
                className="featuredCard"
                role="group"
                aria-roledescription="slide"
                aria-label={`${idx + 1} di ${displayItems.length}: ${item.name}`}
                {...makeLongPressProps(
                  onLongPress ? () => onLongPress(item) : undefined,
                  () => onSelect(item)
                )}
              >
                <div className="featuredCardThumb">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={item.name}
                      className="mediaCardImg"
                      loading={idx < 4 ? 'eager' : 'lazy'}
                      decoding="async"
                    />
                  ) : (
                    <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                  )}
                  <div className="featuredCardScrim" />
                  <div className="featuredCardMeta">
                    <span className="featuredCardTag">
                      <span>{item.type === 'tv' ? 'Serie TV' : 'Film'}</span>
                      {showRatings && item.score && (
                        <>
                          <span>·</span>
                          <span className="inlineRatingChip">
                            <RatingStarIcon size={10} />
                            <span>{item.score}</span>
                          </span>
                        </>
                      )}
                    </span>
                    <div className="featuredCardTitle">{item.name}</div>
                    <div className="featuredCardSub">
                      {item.year}
                      {item.type === 'tv' && item.seasonsCount > 0 ? ` · ${item.seasonsCount} stagioni` : ''}
                    </div>
                  </div>
                </div>
              </button>
            );
          }

          const posterImg = item.poster || item.cover || item.backdrop;

          if (variant === 'ranked') {
            const rankNum = idx + 1;
            const isDoubleDigit = rankNum >= 10;
            return (
              <button
                key={item.id}
                type="button"
                className="rankedCard"
                role="group"
                aria-roledescription="slide"
                aria-label={`Numero ${rankNum}: ${item.name}`}
                {...makeLongPressProps(
                  onLongPress ? () => onLongPress(item) : undefined,
                  () => onSelect(item)
                )}
              >
                <svg
                  className={`rankNumberSvg${isDoubleDigit ? ' isTwoDigits' : ''}`}
                  viewBox={isDoubleDigit ? '0 0 108 104' : '0 0 74 104'}
                  aria-hidden="true"
                >
                  <text
                    x={isDoubleDigit ? '2' : '4'}
                    y="88"
                    className="rankNumberText"
                  >
                    {rankNum}
                  </text>
                </svg>
                <div className="posterCardThumb rankedPosterThumb">
                  {posterImg ? (
                    <img
                      src={posterImg}
                      alt={item.name}
                      className="mediaCardImg"
                      loading={idx < 5 ? 'eager' : 'lazy'}
                      decoding="async"
                    />
                  ) : (
                    <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                  )}
                  {showRatings && item.score && (
                    <span className="posterScorePill">
                      <RatingStarIcon size={9.5} />
                      <span>{item.score}</span>
                    </span>
                  )}
                </div>
              </button>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              className="posterCard"
              role="group"
              aria-roledescription="slide"
              aria-label={`${idx + 1} di ${displayItems.length}: ${item.name}`}
              {...makeLongPressProps(
                onLongPress ? () => onLongPress(item) : undefined,
                () => onSelect(item)
              )}
            >
              <div className="posterCardThumb">
                {posterImg ? (
                  <img
                    src={posterImg}
                    alt={item.name}
                    className="mediaCardImg"
                    loading={idx < 6 ? 'eager' : 'lazy'}
                    decoding="async"
                  />
                ) : (
                  <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                )}
                {showRatings && item.score && (
                  <span className="posterScorePill">
                    <RatingStarIcon size={9.5} />
                    <span>{item.score}</span>
                  </span>
                )}
                <div className="mediaCardOverlay">
                  <span className="mediaCardPlayCircle">
                    <PlaySolidIcon size={16} />
                  </span>
                </div>
              </div>
              <div className="mediaCardInfo">
                <div className="mediaCardTitle">{item.name}</div>
                <div className="mediaCardSub">
                  {item.year && <span>{item.year}</span>}
                  {item.type === 'tv' && item.seasonsCount > 0 && (
                    <span>· {item.seasonsCount} stag.</span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
});

interface ContinueCarouselProps {
  items: WatchProgressItem[];
  onResume: (item: WatchProgressItem) => void;
  onRemove: (id: number) => void;
  onLongPress?: (item: WatchProgressItem) => void;
}

export const ContinueCarousel = React.memo(function ContinueCarousel({
  items,
  onResume,
  onRemove,
  onLongPress,
}: ContinueCarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollEdges = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    syncScrollEdges();
    el.addEventListener('scroll', syncScrollEdges, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncScrollEdges);
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', syncScrollEdges);
      ro?.disconnect();
    };
  }, [items.length, syncScrollEdges]);

  if (!items.length) return null;

  const scrollByDir = (dir: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(260, Math.round(el.clientWidth * 0.78));
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * step, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <section className="carouselSection" aria-roledescription="carousel" aria-label="Continua a guardare">
      <div className="rowHeader">
        <h2 className="rowTitle">Continua a guardare</h2>
        {(canScrollLeft || canScrollRight) && (
          <div className="rowNavBtns">
            <button
              type="button"
              className="rowNavBtn tapScaleBtn"
              aria-label="Scorri indietro Continua a guardare"
              disabled={!canScrollLeft}
              onClick={() => scrollByDir(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="rowNavBtn tapScaleBtn"
              aria-label="Scorri avanti Continua a guardare"
              disabled={!canScrollRight}
              onClick={() => scrollByDir(1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <div className="carouselTrack variant-continue" ref={trackRef} role="group" aria-label="Titoli iniziati">
        <AnimatePresence mode="popLayout" initial={false}>
          {items.map((item) => {
            const pct =
              item.duration > 0 ? Math.min(100, Math.max(2, (item.currentTime / item.duration) * 100)) : 4;
            const remMin =
              item.duration > item.currentTime
                ? Math.max(1, Math.round((item.duration - item.currentTime) / 60))
                : 0;
            const sub =
              item.type === 'tv' && item.seasonNumber && item.episodeNumber
                ? `S${item.seasonNumber} E${item.episodeNumber}${remMin ? ` · ${remMin}m rimasti` : ''}`
                : remMin
                  ? `${remMin}m rimasti`
                  : 'Riprendi';

            return (
              <motion.div
                key={item.id}
                layout="position"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.84 }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                className="continueCard"
              >
                <button
                  type="button"
                  className="continueRemoveBtn tapScaleBtn"
                  aria-label={`Rimuovi ${item.name} da Continua a guardare`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(item.id);
                  }}
                >
                  <X size={13} />
                </button>
                <button
                  type="button"
                  className="continueCardInner"
                  {...makeLongPressProps(
                    onLongPress ? () => onLongPress(item) : undefined,
                    () => onResume(item)
                  )}
                >
                  <div className="continueCardThumb">
                    {item.cover && (
                      <img src={item.cover} alt={item.name} className="mediaCardImg" loading="lazy" />
                    )}
                    <div className="continuePlayOverlay">
                      <span className="mediaCardPlayCircle">
                        <PlaySolidIcon size={16} />
                      </span>
                    </div>
                    <div className="mediaProgressTrack">
                      <div className="mediaProgressFill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="mediaCardInfo">
                    <div className="mediaCardTitle">{item.name}</div>
                    <div className="mediaCardSub">{sub}</div>
                  </div>
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </section>
  );
});
