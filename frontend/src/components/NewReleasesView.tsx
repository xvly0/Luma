import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { makeLongPressProps } from '../utils/longPress';
import type { MediaFilter, MediaItem } from '../types';

interface NewReleasesViewProps {
  latestItems: MediaItem[];
  recentItems: MediaItem[];
  loading?: boolean;
  showRatings?: boolean;
  onSelect: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
}

type NewsTab = 'latest' | 'recent';

const TYPE_OPTIONS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'movie', label: 'Film' },
  { id: 'tv', label: 'Serie TV' },
];

export const NewReleasesView = React.memo(function NewReleasesView({
  latestItems,
  recentItems,
  loading = false,
  showRatings = true,
  onSelect,
  onLongPress,
}: NewReleasesViewProps) {
  const [section, setSection] = useState<NewsTab>('latest');
  const [typeFilter, setTypeFilter] = useState<MediaFilter>('all');

  const list = useMemo(() => {
    const src = section === 'latest' ? latestItems : recentItems;
    if (typeFilter === 'all') return src;
    return src.filter((item) => item.type === typeFilter);
  }, [section, typeFilter, latestItems, recentItems]);

  const spotlight = list[0] || null;
  const rest = list.slice(1, 19);
  const typeSegIdx = Math.max(0, TYPE_OPTIONS.findIndex((f) => f.id === typeFilter));

  return (
    <div className="viewShell">
      <div className="viewTitleRow">
        <h1 className="viewHeading">Novità</h1>
        <div
          className="filterPills gpuSegmented"
          role="tablist"
          aria-label="Filtra novità"
          style={{ '--seg-idx': typeSegIdx, '--seg-count': 3 } as React.CSSProperties}
        >
          <span className="gpuSegSlider" aria-hidden="true" />
          {TYPE_OPTIONS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={typeFilter === f.id}
              className={`filterPillBtn${typeFilter === f.id ? ' active' : ''}`}
              onClick={() => setTypeFilter(f.id)}
            >
              <span>{f.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="genreChipStrip" role="tablist" aria-label="Ordina novità">
        <button
          type="button"
          role="tab"
          aria-selected={section === 'latest'}
          className={`genreStripBtn${section === 'latest' ? ' active' : ''}`}
          onClick={() => setSection('latest')}
        >
          Ultime uscite
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'recent'}
          className={`genreStripBtn${section === 'recent' ? ' active' : ''}`}
          onClick={() => setSection('recent')}
        >
          Aggiunti ora
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {loading && list.length === 0 ? (
          <motion.div
            key="news-skeleton"
            aria-busy="true"
            aria-label="Caricamento novità"
            style={{ display: 'flex', flexDirection: 'column', gap: 22 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.14, ease: 'easeOut' } }}
            transition={{ duration: 0.22 }}
          >
            <div className="newsSpotlightCard">
              <div className="newsSpotlightThumb skeleton" />
            </div>
            <div className="posterGrid">
              {Array.from({ length: 18 }).map((_, i) => {
                const titleW = [78, 66, 86, 72, 82, 62][i % 6];
                return (
                  <div key={i} className="posterGridItem">
                    <div className="posterCardThumb skeleton" />
                    <div className="skeletonCardInfo">
                      <div className="skeleton" style={{ height: 13, width: `${titleW}%`, borderRadius: 6 }} />
                      <div className="skeleton" style={{ height: 11, width: '36%', borderRadius: 5 }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        ) : list.length === 0 ? (
          <motion.div
            key="news-empty"
            className="emptyState"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            transition={{ duration: 0.28 }}
          >
            <div className="emptyStateIcon">
              <Sparkles size={24} />
            </div>
            <p>Nessuna novità disponibile per questo filtro.</p>
          </motion.div>
        ) : (
          <motion.div
            key={`${section}-${typeFilter}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 22 }}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
          {spotlight && (
            <button
              type="button"
              className="newsSpotlightCard"
              {...makeLongPressProps(
                onLongPress ? () => onLongPress(spotlight) : undefined,
                () => onSelect(spotlight)
              )}
            >
              <div className="newsSpotlightThumb">
                {(spotlight.backdrop || spotlight.cover || spotlight.poster) && (
                  <img
                    src={spotlight.backdrop || spotlight.cover || spotlight.poster}
                    alt={spotlight.name}
                    className="mediaCardImg"
                    decoding="async"
                  />
                )}
                <div className="newsSpotlightScrim" />
                <div className="newsSpotlightContent">
                  <span className="heroTypeTag">
                    {section === 'latest' ? 'In evidenza · Nuova uscita' : 'Appena aggiunto'}
                  </span>
                  <div className="newsSpotlightTitle">{spotlight.name}</div>
                  <div className="newsSpotlightMeta">
                    <span>{spotlight.type === 'tv' ? 'Serie TV' : 'Film'}</span>
                    {spotlight.year && <span>· {spotlight.year}</span>}
                    {showRatings && spotlight.score && (
                      <span className="inlineRatingChip">
                        <span>·</span>
                        <RatingStarIcon size={11} />
                        <span>{spotlight.score}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </button>
          )}

          <div className="posterGrid">
            {rest.map((item) => {
              const img = item.poster || item.cover || item.backdrop;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="posterGridItem"
                  {...makeLongPressProps(
                    onLongPress ? () => onLongPress(item) : undefined,
                    () => onSelect(item)
                  )}
                >
                  <div className="posterCardThumb">
                    {img ? (
                      <img
                        src={img}
                        alt={item.name}
                        className="mediaCardImg"
                        loading="lazy"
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
        </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
