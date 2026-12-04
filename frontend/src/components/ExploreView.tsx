import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownWideNarrow, Compass } from 'lucide-react';
import { searchCatalog } from '../api';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { makeLongPressProps } from '../utils/longPress';
import type { GenreItem, MediaFilter, MediaItem } from '../types';

interface ExploreViewProps {
  genres: GenreItem[];
  initialGenreId?: number | null;
  initialGenreNonce?: number;
  showRatings?: boolean;
  onSelect: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
}

type ExploreSortId = 'views' | 'release_date' | 'created_at';

const TYPE_OPTIONS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'movie', label: 'Film' },
  { id: 'tv', label: 'Serie TV' },
];

const SORT_OPTIONS: { id: ExploreSortId; label: string }[] = [
  { id: 'views', label: 'Popolari' },
  { id: 'release_date', label: 'Più recenti' },
  { id: 'created_at', label: 'Appena aggiunti' },
];

export function formatGenreLabel(name: string): string {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'televisione film') return 'Film TV';
  if (!trimmed) return trimmed;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export const ExploreView = React.memo(function ExploreView({
  genres,
  initialGenreId = null,
  initialGenreNonce = 0,
  showRatings = true,
  onSelect,
  onLongPress,
}: ExploreViewProps) {
  const [typeFilter, setTypeFilter] = useState<MediaFilter>('all');
  const [sortBy, setSortBy] = useState<ExploreSortId>('views');
  const [genreId, setGenreId] = useState<number | null>(initialGenreId);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const loadMoreCtrlRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialGenreId !== undefined && initialGenreId !== null) {
      setGenreId(initialGenreId);
    }
  }, [initialGenreId, initialGenreNonce]);

  useEffect(() => {
    loadMoreCtrlRef.current?.abort();
    loadMoreCtrlRef.current = null;
    setLoadingMore(false);

    const ctrl = new AbortController();
    setLoading(true);
    searchCatalog({ type: typeFilter, genre: genreId, sort: sortBy, page: 1 }, ctrl.signal)
      .then((res) => {
        setItems(res.items || []);
        setPage(res.page || 1);
        setLastPage(res.lastPage || 1);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [typeFilter, genreId, sortBy]);

  useEffect(() => {
    return () => {
      loadMoreCtrlRef.current?.abort();
    };
  }, []);

  const handleLoadMore = () => {
    if (loadingMore || page >= lastPage) return;
    const nextPage = page + 1;
    loadMoreCtrlRef.current?.abort();
    const ctrl = new AbortController();
    loadMoreCtrlRef.current = ctrl;
    setLoadingMore(true);
    searchCatalog({ type: typeFilter, genre: genreId, sort: sortBy, page: nextPage }, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const merged = [...prev];
          for (const it of res.items || []) {
            if (!seen.has(it.id)) merged.push(it);
          }
          return merged;
        });
        setPage(res.page || nextPage);
        setLastPage(res.lastPage || lastPage);
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setLoadingMore(false);
      });
  };

  const activeTypeIdx = Math.max(0, TYPE_OPTIONS.findIndex((f) => f.id === typeFilter));
  const visibleGenres = genres.filter((g) => g.name.trim().toLowerCase() !== 'soap');

  return (
    <div className="viewShell">
      <div className="viewTitleRow">
        <h1 className="viewHeading">Esplora</h1>
        <div
          className="filterPills gpuSegmented"
          role="tablist"
          aria-label="Tipo catalogo"
          style={{ '--seg-idx': activeTypeIdx, '--seg-count': 3 } as React.CSSProperties}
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

      <div className="exploreSortRow" role="tablist" aria-label="Ordina catalogo">
        <span className="exploreSortLabel" aria-hidden="true">
          <ArrowDownWideNarrow size={13.5} />
          <span>Ordina:</span>
        </span>
        {SORT_OPTIONS.map((opt) => {
          const active = sortBy === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`exploreSortChip${active ? ' active' : ''}`}
              onClick={() => setSortBy(opt.id)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {visibleGenres.length > 0 && (
        <div className="genreChipStrip" role="tablist" aria-label="Filtra per genere">
          <button
            type="button"
            role="tab"
            aria-selected={genreId === null}
            className={`genreStripBtn${genreId === null ? ' active' : ''}`}
            onClick={() => setGenreId(null)}
          >
            Tutti i generi
          </button>

          {visibleGenres.map((g) => {
            const active = genreId === g.id;
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`genreStripBtn${active ? ' active' : ''}`}
                onClick={() => setGenreId(g.id)}
              >
                {formatGenreLabel(g.name)}
              </button>
            );
          })}
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.div
            key="explore-skeleton"
            className="posterGrid"
            aria-busy="true"
            aria-label="Caricamento esplora"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.14, ease: 'easeOut' } }}
            transition={{ duration: 0.22 }}
          >
            {Array.from({ length: 18 }).map((_, i) => {
              const titleW = [76, 64, 88, 70, 82, 62][i % 6];
              return (
                <div key={i} className="posterGridItem">
                  <div className="posterCardThumb skeleton" />
                  <div className="skeletonCardInfo">
                    <div className="skeleton" style={{ height: 13, width: `${titleW}%`, borderRadius: 6 }} />
                    <div className="skeleton" style={{ height: 11, width: '38%', borderRadius: 5 }} />
                  </div>
                </div>
              );
            })}
          </motion.div>
        ) : items.length === 0 ? (
          <motion.div
            key="explore-empty"
            className="emptyState"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            transition={{ duration: 0.28 }}
          >
            <div className="emptyStateIcon">
              <Compass size={24} />
            </div>
            <p>Nessun titolo disponibile per questa combinazione di filtri.</p>
          </motion.div>
        ) : (
          <motion.div
            key={`${typeFilter}-${genreId ?? 'all'}-${sortBy}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
          <div className="posterGrid">
            {items.map((item) => {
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

          {page < lastPage && (
            <div className="loadMoreWrap">
              <button
                type="button"
                className="btnGlass tapScaleBtn"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? 'Caricamento…' : 'Carica altri titoli'}
              </button>
            </div>
          )}
        </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
