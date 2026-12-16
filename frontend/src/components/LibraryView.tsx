import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, Heart, RotateCw, Trash2, X } from 'lucide-react';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { useDownloads } from './DownloadsContext';
import { DownloadRingIcon } from './DownloadRingIcon';
import { formatDownloadBytes, type DownloadItem } from '../utils/downloads';
import { makeLongPressProps } from '../utils/longPress';
import type { MediaFilter, MediaItem, WatchProgressItem } from '../types';

interface LibraryViewProps {
  myList: MediaItem[];
  continueList: WatchProgressItem[];
  favorites: MediaItem[];
  showRatings?: boolean;
  onSelect: (item: MediaItem) => void;
  onLongPress?: (item: MediaItem) => void;
  onLongPressContinue?: (item: WatchProgressItem) => void;
  onResume: (item: WatchProgressItem) => void;
  onRemoveContinue: (id: number) => void;
  onRemoveSaved: (item: MediaItem) => void;
  onRemoveFavorite: (item: MediaItem) => void;
  onPlayOffline?: (item: DownloadItem) => void;
}

const FILTERS: { id: MediaFilter; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'movie', label: 'Film' },
  { id: 'tv', label: 'Serie TV' },
];

export const LibraryView = React.memo(function LibraryView({
  myList,
  continueList,
  favorites,
  showRatings = true,
  onSelect,
  onLongPress,
  onLongPressContinue,
  onResume,
  onRemoveContinue,
  onRemoveSaved,
  onRemoveFavorite,
  onPlayOffline,
}: LibraryViewProps) {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const downloads = useDownloads();

  const filteredDownloads = useMemo(
    () =>
      filter === 'all'
        ? downloads.items
        : downloads.items.filter((i) => i.type === filter),
    [downloads.items, filter]
  );

  const filteredContinue = useMemo(
    () => (filter === 'all' ? continueList : continueList.filter((i) => i.type === filter)),
    [continueList, filter]
  );

  const filteredList = useMemo(
    () => (filter === 'all' ? myList : myList.filter((i) => i.type === filter)),
    [myList, filter]
  );

  const filteredFavorites = useMemo(
    () => (filter === 'all' ? favorites : favorites.filter((i) => i.type === filter)),
    [favorites, filter]
  );

  const isCompletelyEmpty =
    myList.length === 0 &&
    continueList.length === 0 &&
    favorites.length === 0 &&
    downloads.items.length === 0;
  const isFilteredEmpty =
    filteredList.length === 0 &&
    filteredContinue.length === 0 &&
    filteredFavorites.length === 0 &&
    filteredDownloads.length === 0;
  const activeFilterIdx = Math.max(0, FILTERS.findIndex((f) => f.id === filter));

  return (
    <div className="viewShell">
      <div className="viewTitleRow">
        <h1 className="viewHeading">La mia libreria</h1>
        {!isCompletelyEmpty && (
          <div
            className="filterPills gpuSegmented"
            role="tablist"
            aria-label="Filtra libreria"
            style={{ '--seg-idx': activeFilterIdx, '--seg-count': 3 } as React.CSSProperties}
          >
            <span className="gpuSegSlider" aria-hidden="true" />
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                className={`filterPillBtn${filter === f.id ? ' active' : ''}`}
                onClick={() => setFilter(f.id)}
              >
                <span>{f.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {isCompletelyEmpty ? (
          <motion.div
            key="lib-empty-all"
            className="emptyState"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="emptyStateIcon">
              <Bookmark size={24} />
            </div>
            <p>I film e le serie che salvi o inizi a guardare appariranno qui.</p>
          </motion.div>
        ) : isFilteredEmpty ? (
          <motion.div
            key={`lib-empty-${filter}`}
            className="emptyState"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="emptyStateIcon">
              <Bookmark size={24} />
            </div>
            <p>Nessun contenuto di questa categoria nella tua libreria.</p>
          </motion.div>
        ) : (
          <motion.div
            key={`lib-content-${filter}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            style={{ display: 'flex', flexDirection: 'column', gap: 34 }}
          >
          <AnimatePresence initial={false}>
            {filteredDownloads.length > 0 && (
              <motion.section
                key="lib-sec-downloads"
                className="libraryDownloadsSection"
                initial={false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="libraryDownloadsHeader">
                  <h2 className="rowTitle">Download offline</h2>
                  <span className="libraryDownloadsCount">
                    {filteredDownloads.length}
                  </span>
                </div>
                <div className="libraryDownloadsList">
                  {filteredDownloads.map((dl) => {
                    const isBusy =
                      dl.status === 'queued' ||
                      dl.status === 'resolving' ||
                      dl.status === 'downloading';
                    const sizeStr = formatDownloadBytes(dl.bytesDownloaded);
                    const subText =
                      dl.type === 'tv' && dl.seasonNumber && dl.episodeNumber
                        ? `S${dl.seasonNumber} E${dl.episodeNumber}${dl.episodeName ? ` · ${dl.episodeName}` : ''}`
                        : dl.year || 'Film';
                    return (
                      <div key={dl.key} className="libraryDownloadRow">
                        <button
                          type="button"
                          className="libraryDownloadMain tapScaleBtn"
                          disabled={dl.status !== 'completed'}
                          onClick={() => {
                            if (dl.status === 'completed' && onPlayOffline) {
                              onPlayOffline(dl);
                            }
                          }}
                        >
                          <div className="libraryDownloadThumb">
                            {dl.cover && (
                              <img src={dl.cover} alt={dl.titleName} loading="lazy" decoding="async" />
                            )}
                            {dl.status === 'completed' && (
                              <span className="libraryDownloadPlayBadge" aria-hidden="true">
                                <PlaySolidIcon size={13} />
                              </span>
                            )}
                            {dl.status === 'downloading' && dl.progress > 0 && (
                              <div className="mediaProgressTrack">
                                <div
                                  className="mediaProgressFill"
                                  style={{ width: `${Math.min(100, Math.max(2, dl.progress))}%` }}
                                />
                              </div>
                            )}
                          </div>
                          <div className="libraryDownloadMeta">
                            <div className="libraryDownloadTitle">{dl.titleName}</div>
                            <div className="libraryDownloadSub">{subText}</div>
                            <div className="libraryDownloadState">
                              {dl.status === 'completed' ? (
                                <span className="libraryDownloadDone">
                                  Pronto offline{sizeStr ? ` · ${sizeStr}` : ''}
                                </span>
                              ) : dl.status === 'downloading' ? (
                                <span className="libraryDownloadActive">
                                  Download {Math.round(dl.progress)}%
                                  {sizeStr ? ` · ${sizeStr}` : ''}
                                </span>
                              ) : dl.status === 'error' ? (
                                <span className="libraryDownloadError">
                                  {dl.error || 'Download interrotto · riprova'}
                                </span>
                              ) : (
                                <span className="libraryDownloadActive">
                                  {dl.status === 'queued' ? 'In coda…' : 'Preparazione…'}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        {dl.status === 'error' && (
                          <button
                            type="button"
                            className="libraryDownloadActionBtn isRetry tapScaleBtn"
                            aria-label="Riprendi download"
                            title="Riprendi download"
                            onClick={() => {
                              downloads.startDownload({
                                titleId: dl.titleId,
                                slug: dl.slug,
                                titleName: dl.titleName,
                                type: dl.type,
                                cover: dl.cover,
                                year: dl.year,
                                seasonNumber: dl.seasonNumber ?? undefined,
                                episodeId: dl.episodeId ?? undefined,
                                episodeNumber: dl.episodeNumber ?? undefined,
                                episodeName: dl.episodeName,
                              });
                            }}
                          >
                            <RotateCw size={15} strokeWidth={2.2} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="libraryDownloadActionBtn tapScaleBtn"
                          aria-label={isBusy ? 'Annulla download' : 'Elimina download'}
                          onClick={() => {
                            if (isBusy) {
                              downloads.cancelDownload(dl.key);
                            } else {
                              downloads.deleteDownload(dl.key);
                            }
                          }}
                        >
                          {isBusy ? (
                            <DownloadRingIcon status={dl.status} progress={dl.progress} size={28} />
                          ) : (
                            <Trash2 size={15.5} strokeWidth={2} />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {filteredContinue.length > 0 && (
              <motion.section
                key="lib-sec-continue"
                initial={false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              >
                <h2 className="rowTitle" style={{ marginBottom: 14 }}>
                  Continua a guardare
                </h2>
                <div className="continueGrid">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {filteredContinue.map((item) => {
                      const pct =
                        item.duration > 0
                          ? Math.min(100, Math.max(2, (item.currentTime / item.duration) * 100))
                          : 5;
                      return (
                        <motion.div
                          key={item.id}
                          layout="position"
                          initial={{ opacity: 0, scale: 0.92 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.82 }}
                          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                          className="continueGridCard"
                        >
                          <button
                            type="button"
                            className="continueRemoveBtn tapScaleBtn"
                            aria-label={`Rimuovi ${item.name}`}
                            onClick={() => onRemoveContinue(item.id)}
                          >
                            <X size={13} />
                          </button>
                          <button
                            type="button"
                            className="continueCardInner"
                            {...makeLongPressProps(
                              onLongPressContinue ? () => onLongPressContinue(item) : undefined,
                              () => onResume(item)
                            )}
                          >
                            <div className="continueCardThumb">
                              {item.cover && (
                                <img
                                  src={item.cover}
                                  alt={item.name}
                                  className="mediaCardImg"
                                  loading="lazy"
                                  decoding="async"
                                />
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
                              <div className="mediaCardSub">
                                {item.type === 'tv' && item.seasonNumber && item.episodeNumber
                                  ? `S${item.seasonNumber} E${item.episodeNumber}`
                                  : item.year || 'Riprendi'}
                              </div>
                            </div>
                          </button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.section>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {filteredList.length > 0 && (
              <motion.section
                key="lib-sec-mylist"
                initial={false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              >
                <h2 className="rowTitle" style={{ marginBottom: 14 }}>
                  La mia lista
                </h2>
                <div className="posterGrid">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {filteredList.map((item) => {
                      const img = item.poster || item.cover || item.backdrop;
                      return (
                        <motion.div
                          key={item.id}
                          layout="position"
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.82 }}
                          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                          className="posterGridCardWrap"
                        >
                          <button
                            type="button"
                            className="continueRemoveBtn tapScaleBtn"
                            aria-label={`Rimuovi ${item.name} dalla lista`}
                            onClick={() => onRemoveSaved(item)}
                          >
                            <X size={13} />
                          </button>
                          <button
                            type="button"
                            className="posterGridItem"
                            style={{ width: '100%' }}
                            {...makeLongPressProps(
                              onLongPress ? () => onLongPress(item) : undefined,
                              () => onSelect(item)
                            )}
                          >
                            <div className="posterCardThumb">
                              {img && (
                                <img
                                  src={img}
                                  alt={item.name}
                                  className="mediaCardImg"
                                  loading="lazy"
                                  decoding="async"
                                />
                              )}
                              {showRatings && item.score && (
                                <span className="posterScorePill posterScoreLeft">
                                  <RatingStarIcon size={9.5} />
                                  <span>{item.score}</span>
                                </span>
                              )}
                            </div>
                            <div className="mediaCardInfo">
                              <div className="mediaCardTitle">{item.name}</div>
                              <div className="mediaCardSub">{item.year}</div>
                            </div>
                          </button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.section>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {filteredFavorites.length > 0 && (
              <motion.section
                key="lib-sec-favorites"
                initial={false}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
              >
                <h2 className="rowTitle" style={{ marginBottom: 14 }}>
                  Preferiti
                </h2>
                <div className="posterGrid">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {filteredFavorites.map((item) => {
                      const img = item.poster || item.cover || item.backdrop;
                      return (
                        <motion.div
                          key={item.id}
                          layout="position"
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.82 }}
                          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                          className="posterGridCardWrap"
                        >
                          <button
                            type="button"
                            className="continueRemoveBtn tapScaleBtn"
                            aria-label={`Rimuovi ${item.name} dai preferiti`}
                            onClick={() => onRemoveFavorite(item)}
                          >
                            <X size={13} />
                          </button>
                          <button
                            type="button"
                            className="posterGridItem"
                            style={{ width: '100%' }}
                            {...makeLongPressProps(
                              onLongPress ? () => onLongPress(item) : undefined,
                              () => onSelect(item)
                            )}
                          >
                            <div className="posterCardThumb">
                              {img && (
                                <img
                                  src={img}
                                  alt={item.name}
                                  className="mediaCardImg"
                                  loading="lazy"
                                  decoding="async"
                                />
                              )}
                              <span className="posterFavoriteBadge" aria-label="Preferito">
                                <Heart size={10.5} fill="currentColor" strokeWidth={2.4} />
                              </span>
                            </div>
                            <div className="mediaCardInfo">
                              <div className="mediaCardTitle">{item.name}</div>
                              <div className="mediaCardSub">{item.year}</div>
                            </div>
                          </button>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.section>
            )}
          </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
