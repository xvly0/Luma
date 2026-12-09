import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  Compass,
  Drama,
  Eye,
  Film,
  Fingerprint,
  Flame,
  Flower2,
  Ghost,
  Globe,
  Heart,
  Landmark,
  Laugh,
  Mountain,
  Music,
  Orbit,
  Palette,
  Radio,
  Rocket,
  Scale,
  Search,
  Shield,
  Sparkles,
  Star,
  Swords,
  Tv,
  Users,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { searchCatalog } from '../api';
import { addRecentSearch, getRecentSearches, removeRecentSearch } from '../storage';
import { formatGenreLabel } from './ExploreView';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import { makeLongPressProps } from '../utils/longPress';
import type { GenreItem, MediaFilter, MediaItem } from '../types';

function GenreIcon({ name }: { name: string }) {
  const key = name.trim().toLowerCase();
  const p = { size: 17, strokeWidth: 1.9 };
  if (key === 'azione') return <Flame {...p} />;
  if (key === 'action & adventure') return <Swords {...p} />;
  if (key === 'avventura') return <Compass {...p} />;
  if (key === 'animazione') return <Palette {...p} />;
  if (key === 'commedia') return <Laugh {...p} />;
  if (key === 'crime') return <Fingerprint {...p} />;
  if (key === 'documentario') return <Globe {...p} />;
  if (key === 'dramma') return <Drama {...p} />;
  if (key === 'famiglia') return <Users {...p} />;
  if (key === 'fantasy') return <Wand2 {...p} />;
  if (key === 'storia') return <Landmark {...p} />;
  if (key === 'horror') return <Ghost {...p} />;
  if (key === 'kids') return <Star {...p} />;
  if (key === 'korean drama') return <Flower2 {...p} />;
  if (key === 'musica') return <Music {...p} />;
  if (key === 'mistero') return <Eye {...p} />;
  if (key === 'reality') return <Radio {...p} />;
  if (key === 'romance') return <Heart {...p} />;
  if (key === 'sci-fi & fantasy') return <Orbit {...p} />;
  if (key === 'fantascienza') return <Rocket {...p} />;
  if (key === 'soap') return <Sparkles {...p} />;
  if (key === 'thriller') return <Zap {...p} />;
  if (key === 'televisione film') return <Tv {...p} />;
  if (key === 'guerra') return <Shield {...p} />;
  if (key === 'war & politics') return <Scale {...p} />;
  if (key === 'western') return <Mountain {...p} />;
  return <Film {...p} />;
}

interface SearchViewProps {
  genres: GenreItem[];
  showRatings?: boolean;
  isActive?: boolean;
  onSelect: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
  onExploreGenre: (genre: GenreItem) => void;
}

const TYPE_FILTERS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'movie', label: 'Film' },
  { id: 'tv', label: 'Serie TV' },
];

export const SearchView = React.memo(function SearchView({
  genres,
  showRatings = true,
  isActive = true,
  onSelect,
  onLongPress,
  onExploreGenre,
}: SearchViewProps) {
  const lg = useMobileLiquidGlass();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<MediaFilter>('all');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => getRecentSearches());

  useEffect(() => {
    if (isActive) {
      setRecent(getRecentSearches());
      const isDesktopPointer =
        typeof window !== 'undefined' &&
        window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      if (isDesktopPointer) {
        const t = window.setTimeout(() => {
          inputRef.current?.focus({ preventScroll: true });
        }, 60);
        return () => window.clearTimeout(t);
      }
    }
  }, [isActive]);

  useEffect(() => {
    const cleanQ = query.trim();
    if (cleanQ.length < 2) {
      setItems([]);
      setLoading(false);
      return;
    }

    const ctrl = new AbortController();
    setLoading(true);

    const timer = window.setTimeout(() => {
      searchCatalog({ q: cleanQ, type: typeFilter, page: 1 }, ctrl.signal)
        .then((res) => {
          setItems(res.items || []);
          setLoading(false);
          setRecent(addRecentSearch(cleanQ));
        })
        .catch((err: unknown) => {
          if (err instanceof Error && err.name === 'AbortError') return;
          setLoading(false);
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, typeFilter]);

  const showingResults = query.trim().length >= 2;
  const activeTypeIdx = Math.max(0, TYPE_FILTERS.findIndex((f) => f.id === typeFilter));
  const visibleGenres = genres.filter((g) => g.name.trim().toLowerCase() !== 'soap');

  return (
    <div className="viewShell searchViewShell">
      <h1 className="viewHeading">Cerca</h1>

      {lg.enabled ? (
        <LiquidGlassSurface
          variant="regular"
          theme="dark"
          shape="capsule"
          blur={lg.blur}
          refractionHeight={14}
          refractionAmount={Math.min(24, lg.refraction)}
          surfaceColor={lg.neutralSurface}
          chromaticAberration={lg.chromatic ? 0.45 : 0}
          className="searchBarBox lumaSearchBarGlass"
        >
          <Search size={19} className="searchBarIcon" />
          <input
            ref={inputRef}
            type="text"
            className="searchBarInput"
            placeholder="Titoli, serie TV, saghe o registi…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <AnimatePresence>
            {query && (
              <motion.button
                key="search-clear-x"
                type="button"
                className="searchBarClear tapScaleBtn"
                aria-label="Cancella ricerca"
                initial={{ opacity: 0, scale: 0.65, rotate: -45 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.65, rotate: 45 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                onClick={() => {
                  setQuery('');
                  setTypeFilter('all');
                  inputRef.current?.focus();
                }}
              >
                <X size={15} />
              </motion.button>
            )}
          </AnimatePresence>
        </LiquidGlassSurface>
      ) : (
        <div className="searchBarBox">
          <Search size={19} className="searchBarIcon" />
          <input
            ref={inputRef}
            type="text"
            className="searchBarInput"
            placeholder="Titoli, serie TV, saghe o registi…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <AnimatePresence>
            {query && (
              <motion.button
                key="search-clear-x"
                type="button"
                className="searchBarClear tapScaleBtn"
                aria-label="Cancella ricerca"
                initial={{ opacity: 0, scale: 0.65, rotate: -45 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.65, rotate: 45 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                onClick={() => {
                  setQuery('');
                  setTypeFilter('all');
                  inputRef.current?.focus();
                }}
              >
                <X size={15} />
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      )}

      {showingResults && (
        <div className="searchControlsRow tabFadeIn">
          <div
            className="filterPills gpuSegmented"
            role="tablist"
            aria-label="Tipo contenuto"
            style={{ '--seg-idx': activeTypeIdx, '--seg-count': 3 } as React.CSSProperties}
          >
            <span className="gpuSegSlider" aria-hidden="true" />
            {TYPE_FILTERS.map((f) => (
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
          {!loading && items.length > 0 && (
            <span className="searchResultCount">
              {items.length} {items.length === 1 ? 'risultato' : 'risultati'}
            </span>
          )}
        </div>
      )}

      {!showingResults ? (
        <div className="tabFadeIn searchBrowseSection" style={{ marginTop: 22 }}>
          <AnimatePresence initial={false}>
            {recent.length > 0 && (
              <motion.div
                key="recent-searches-block"
                initial={false}
                animate={{ opacity: 1, height: 'auto', marginBottom: 28 }}
                exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: 'hidden' }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                <h2
                  className="rowTitle searchBrowseHeading"
                  style={{ marginBottom: 12, fontSize: 15, color: 'var(--text-secondary)' }}
                >
                  Ricerche recenti
                </h2>
                <div className="chipList">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {recent.map((r) => (
                      <motion.span
                        key={r}
                        layout="position"
                        initial={{ opacity: 0, scale: 0.86 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.76 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="chipBtn"
                        style={{ paddingRight: 8 }}
                      >
                        <button
                          type="button"
                          style={{ all: 'unset', display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                          onClick={() => setQuery(r)}
                        >
                          <Clock size={13} style={{ opacity: 0.65 }} />
                          <span>{r}</span>
                        </button>
                        <button
                          type="button"
                          className="tapScaleBtn"
                          aria-label={`Rimuovi ${r}`}
                          style={{ all: 'unset', display: 'inline-flex', cursor: 'pointer', opacity: 0.6 }}
                          onClick={() => setRecent(removeRecentSearch(r))}
                        >
                          <X size={12} />
                        </button>
                      </motion.span>
                    ))}
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {visibleGenres.length > 0 && (
            <div>
              <h2 className="rowTitle searchBrowseHeading" style={{ marginBottom: 14, fontSize: 16 }}>
                Sfoglia per genere
              </h2>
              <div className="genreGrid">
                {visibleGenres.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="genreTile tapScaleBtn"
                    onClick={() => onExploreGenre(g)}
                  >
                    <span className="genreTileName">{formatGenreLabel(g.name)}</span>
                    <span className="genreTileIcon" aria-hidden="true">
                      <GenreIcon name={g.name} />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          {loading && items.length === 0 ? (
            <motion.div
              key="search-skeleton"
              className="posterGrid"
              aria-busy="true"
              aria-label="Ricerca in corso"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.14, ease: 'easeOut' } }}
              transition={{ duration: 0.22 }}
            >
              {Array.from({ length: 18 }).map((_, i) => {
                const titleW = [74, 86, 62, 80, 68, 84][i % 6];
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
            </motion.div>
          ) : items.length === 0 ? (
            <motion.div
              key="search-empty"
              className="emptyState"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.14 } }}
              transition={{ duration: 0.28 }}
            >
              <div className="emptyStateIcon">
                <Search size={24} />
              </div>
              <p>Nessun risultato trovato per “{query.trim()}”.</p>
            </motion.div>
          ) : (
            <motion.div
              key={`${typeFilter}-${query.trim()}`}
              className="posterGrid"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.14 } }}
              transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
            >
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
        </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
});
