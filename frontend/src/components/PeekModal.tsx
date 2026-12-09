import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Heart, Info, Plus, Trash2 } from 'lucide-react';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { LiquidButton, LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import { registerBackHandler } from '../utils/backGuard';
import type { MediaItem, WatchProgressItem } from '../types';

interface PeekModalProps {
  item: MediaItem | null;
  saved: boolean;
  favorite: boolean;
  progress?: WatchProgressItem;
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
  onOpenDetail: (item: MediaItem) => void;
  onToggleSave: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onRemoveContinue?: (id: number) => void;
}

export function PeekModal({
  item,
  saved,
  favorite,
  progress,
  onClose,
  onPlay,
  onOpenDetail,
  onToggleSave,
  onToggleFavorite,
  onRemoveContinue,
}: PeekModalProps) {
  const lg = useMobileLiquidGlass();
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const preventScroll = (e: Event) => {
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', preventScroll, { passive: false });
    window.addEventListener('touchmove', preventScroll, { passive: false });
    const unregBack = registerBackHandler(onClose);
    return () => {
      unregBack();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', preventScroll);
      window.removeEventListener('touchmove', preventScroll);
    };
  }, [item, onClose]);

  const isPortrait = Boolean(item?.poster);
  const coverImg = item ? item.poster || item.cover || item.backdrop : '';
  const hasProgress = Boolean(progress && progress.duration > 0 && progress.currentTime > 30);

  const playLabel =
    hasProgress && item?.type === 'tv' && progress?.seasonNumber && progress?.episodeNumber
      ? `Riprendi · S${progress.seasonNumber} E${progress.episodeNumber}`
      : hasProgress
        ? 'Riprendi visione'
        : 'Riproduci';

  return (
    <AnimatePresence>
      {item && (
        <div
          key="peek-modal-root"
          className="peekOverlayRoot"
          role="dialog"
          aria-modal="true"
          aria-label={`Anteprima rapida: ${item.name}`}
        >
          {/* Separate backdrop so backdrop-filter blur stays 100% live */}
          <motion.div
            className="peekBackdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            onClick={onClose}
          />

          <div className="peekStage" onClick={onClose}>
            <motion.div
              className="peekCoverCard"
              initial={{ opacity: 0, scale: 0.84, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.88, y: 8 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => {
                e.stopPropagation();
                onClose();
                onOpenDetail(item);
              }}
            >
              <div className={`peekCoverThumb${isPortrait ? ' portrait' : ' landscape'}`}>
                {coverImg ? (
                  <img src={coverImg} alt={item.name} className="mediaCardImg" />
                ) : (
                  <div className="skeleton" style={{ width: '100%', height: '100%' }} />
                )}
                {item.score && (
                  <span className="posterScorePill">
                    <RatingStarIcon size={9.5} />
                    <span>{item.score}</span>
                  </span>
                )}
              </div>

              <div className="peekCoverMeta">
                <div className="peekCoverTitle">{item.name}</div>
                <div className="peekCoverSub">
                  <span>{item.type === 'tv' ? 'Serie TV' : 'Film'}</span>
                  {item.year && <span>· {item.year}</span>}
                  {item.type === 'tv' && item.seasonsCount > 0 && (
                    <span>· {item.seasonsCount === 1 ? '1 stag.' : `${item.seasonsCount} stag.`}</span>
                  )}
                </div>
              </div>
            </motion.div>

            {/* Staggered Liquid Glass action menu (Aniwe / iOS Haptic Touch style) */}
            <motion.div
              className={`peekMenuPanel${lg.enabled ? ' isLiquidGlass' : ''}`}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.95 }}
              transition={{ duration: 0.32, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              {lg.enabled ? (
                <LiquidGlassSurface
                  preset="dialog"
                  variant="regular"
                  theme="dark"
                  shape="rounded-rect"
                  cornerRadius={22}
                  blur={Math.max(6, lg.blur)}
                  refractionHeight={20}
                  refractionAmount={Math.max(22, lg.refraction)}
                  surfaceColor={`rgba(22, 24, 32, ${Math.min(0.65, 0.42 + lg.surfaceOpacity * 0.6).toFixed(2)})`}
                  chromaticAberration={lg.chromatic ? 0.4 : 0}
                  className="lumaPeekGlassSurface"
                >
                  <div className="lumaPeekPrimaryWrap">
                    <LiquidButton
                      variant="tinted"
                      tint={lg.primaryTint}
                      theme="dark"
                      shape="capsule"
                      size="md"
                      fullWidth
                      blur={3}
                      refractionHeight={10}
                      refractionAmount={18}
                      style={{ color: lg.primaryTintText }}
                      onClick={() => {
                        onClose();
                        onPlay(item);
                      }}
                      icon={<PlaySolidIcon size={16} />}
                    >
                      <span>{playLabel}</span>
                    </LiquidButton>
                  </div>

                  <div className="peekMenuDivider" />

                  <button
                    type="button"
                    className="peekMenuBtn tapScaleBtn"
                    onClick={() => {
                      onClose();
                      onOpenDetail(item);
                    }}
                  >
                    <span className="peekMenuIcon">
                      <Info size={18} strokeWidth={2} />
                    </span>
                    <span>Apri scheda</span>
                  </button>

                  <button
                    type="button"
                    className="peekMenuBtn tapScaleBtn"
                    onClick={() => onToggleSave(item)}
                  >
                    <span className="peekMenuIcon">
                      {saved ? <Check size={18} strokeWidth={2.3} /> : <Plus size={18} strokeWidth={2.1} />}
                    </span>
                    <span>{saved ? 'Rimuovi dalla lista' : 'Aggiungi alla lista'}</span>
                  </button>

                  <button
                    type="button"
                    className={`peekMenuBtn tapScaleBtn${favorite ? ' isFavorite' : ''}`}
                    onClick={() => onToggleFavorite(item)}
                  >
                    <span className="peekMenuIcon">
                      <Heart
                        size={18}
                        strokeWidth={2.1}
                        fill={favorite ? 'currentColor' : 'none'}
                      />
                    </span>
                    <span>{favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}</span>
                  </button>

                  {progress && onRemoveContinue && (
                    <>
                      <div className="peekMenuDivider" />
                      <button
                        type="button"
                        className="peekMenuBtn danger tapScaleBtn"
                        onClick={() => {
                          onRemoveContinue(item.id);
                          onClose();
                        }}
                      >
                        <span className="peekMenuIcon">
                          <Trash2 size={17} strokeWidth={2} />
                        </span>
                        <span>Rimuovi da Continua</span>
                      </button>
                    </>
                  )}
                </LiquidGlassSurface>
              ) : (
                <>
                  <button
                    type="button"
                    className="peekMenuBtn primary tapScaleBtn"
                    onClick={() => {
                      onClose();
                      onPlay(item);
                    }}
                  >
                    <span className="peekMenuIcon">
                      <PlaySolidIcon size={17} />
                    </span>
                    <span>{playLabel}</span>
                  </button>

                  <div className="peekMenuDivider" />

                  <button
                    type="button"
                    className="peekMenuBtn tapScaleBtn"
                    onClick={() => {
                      onClose();
                      onOpenDetail(item);
                    }}
                  >
                    <span className="peekMenuIcon">
                      <Info size={18} strokeWidth={2} />
                    </span>
                    <span>Apri scheda</span>
                  </button>

                  <button
                    type="button"
                    className="peekMenuBtn tapScaleBtn"
                    onClick={() => onToggleSave(item)}
                  >
                    <span className="peekMenuIcon">
                      {saved ? <Check size={18} strokeWidth={2.3} /> : <Plus size={18} strokeWidth={2.1} />}
                    </span>
                    <span>{saved ? 'Rimuovi dalla lista' : 'Aggiungi alla lista'}</span>
                  </button>

                  <button
                    type="button"
                    className={`peekMenuBtn tapScaleBtn${favorite ? ' isFavorite' : ''}`}
                    onClick={() => onToggleFavorite(item)}
                  >
                    <span className="peekMenuIcon">
                      <Heart
                        size={18}
                        strokeWidth={2.1}
                        fill={favorite ? 'currentColor' : 'none'}
                      />
                    </span>
                    <span>{favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}</span>
                  </button>

                  {progress && onRemoveContinue && (
                    <>
                      <div className="peekMenuDivider" />
                      <button
                        type="button"
                        className="peekMenuBtn danger tapScaleBtn"
                        onClick={() => {
                          onRemoveContinue(item.id);
                          onClose();
                        }}
                      >
                        <span className="peekMenuIcon">
                          <Trash2 size={17} strokeWidth={2} />
                        </span>
                        <span>Rimuovi da Continua</span>
                      </button>
                    </>
                  )}
                </>
              )}
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}
