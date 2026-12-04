import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ImagePlus, Loader2, Search, Trash2, X } from 'lucide-react';
import { AVATAR_CATALOG } from '../data/avatarCatalog';
import { processCustomAvatarFile } from '../utils/avatarCache';
import { registerBackHandler } from '../utils/backGuard';

const AvatarOptionTile = React.memo(function AvatarOptionTile({
  name,
  url,
  selected,
  onPick,
}: {
  name: string;
  url: string;
  selected: boolean;
  onPick: (url: string) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return null;
  }

  return (
    <button
      type="button"
      className={`avatarOptBtn${selected ? ' selected' : ''}${!loaded ? ' isLoading' : ''}`}
      title={name}
      aria-label={`Seleziona ${name}`}
      onClick={() => onPick(url)}
    >
      {!loaded && <span className="avatarOptSkeleton skeleton" aria-hidden="true" />}
      <img
        src={url}
        alt={name}
        className={`avatarOptImg${loaded ? ' isLoaded' : ''}`}
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
      {selected && (
        <span className="avatarOptCheck" aria-hidden="true">
          <Check size={12} strokeWidth={3} />
        </span>
      )}
    </button>
  );
});

interface AvatarPickerDrawerProps {
  open: boolean;
  selectedUrl: string;
  onSelect: (url: string) => void;
  onClose: () => void;
}

export function AvatarPickerDrawer({
  open,
  selectedUrl,
  onSelect,
  onClose,
}: AvatarPickerDrawerProps) {
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isCustomPhoto = Boolean(selectedUrl && selectedUrl.startsWith('data:image/'));

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setUploadErr('');
    setUploading(false);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const blockTouchScroll = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.avatarDrawerSheet')) return;
      e.preventDefault();
    };
    const blockWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.avatarDrawerSheet')) return;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKey, true);
    document.addEventListener('touchmove', blockTouchScroll, { passive: false });
    document.addEventListener('wheel', blockWheel, { passive: false });
    const unregBack = registerBackHandler(onClose);
    return () => {
      unregBack();
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('touchmove', blockTouchScroll);
      document.removeEventListener('wheel', blockWheel);
    };
  }, [open, onClose]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return AVATAR_CATALOG;
    return AVATAR_CATALOG.map((group) => {
      if (group.category.toLowerCase().includes(q)) return group;
      const items = group.items.filter((it) => it.name.toLowerCase().includes(q));
      return items.length > 0 ? { category: group.category, items } : null;
    }).filter((g): g is NonNullable<typeof g> => g !== null);
  }, [query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="avatar-drawer-overlay"
          className="avatarDrawerOverlay"
          role="dialog"
          aria-modal="true"
          aria-label="Scegli Avatar"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            className="avatarDrawerSheet"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="avatarSheetHandle" aria-hidden="true" />

            <div className="avatarSheetHeader">
              <h3 className="avatarSheetTitle">Scegli Avatar</h3>
              <div className="avatarSheetHeaderActions">
                {selectedUrl && (
                  <button
                    type="button"
                    className="avatarRemoveChip tapScaleBtn"
                    onClick={() => {
                      onSelect('');
                      onClose();
                    }}
                  >
                    <Trash2 size={13} />
                    <span>Rimuovi</span>
                  </button>
                )}
                <button
                  type="button"
                  className="avatarCloseBtn tapScaleBtn"
                  onClick={onClose}
                  aria-label="Chiudi selettore avatar"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="avatarSearchWrap">
              <Search size={17} className="avatarSearchIcon" aria-hidden="true" />
              <input
                type="text"
                className="avatarSearchInput"
                placeholder="Cerca serie o personaggio…"
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (listRef.current) listRef.current.scrollTop = 0;
                }}
              />
              {query && (
                <button
                  type="button"
                  className="avatarSearchClear"
                  onClick={() => setQuery('')}
                  aria-label="Cancella ricerca"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setUploading(true);
                setUploadErr('');
                try {
                  const dataUrl = await processCustomAvatarFile(file);
                  onSelect(dataUrl);
                  onClose();
                } catch (err: unknown) {
                  setUploadErr(
                    err instanceof Error ? err.message : 'Impossibile caricare la foto'
                  );
                } finally {
                  setUploading(false);
                }
              }}
            />

            <button
              type="button"
              className={`avatarGalleryBtn tapScaleBtn${isCustomPhoto ? ' hasCustom' : ''}`}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <span className="avatarGalleryThumb" aria-hidden="true">
                {uploading ? (
                  <Loader2 size={18} className="spin" />
                ) : isCustomPhoto ? (
                  <img src={selectedUrl} alt="" className="avatarGalleryThumbImg" />
                ) : (
                  <ImagePlus size={18} strokeWidth={2} />
                )}
              </span>
              <span className="avatarGalleryMeta">
                <span className="avatarGalleryTitle">
                  {uploading
                    ? 'Ottimizzazione foto…'
                    : isCustomPhoto
                      ? 'Cambia foto dalla galleria'
                      : 'Scegli dalla galleria'}
                </span>
                <span className="avatarGallerySub">
                  {isCustomPhoto
                    ? 'Foto personalizzata attiva'
                    : 'Usa una foto personalizzata dal dispositivo'}
                </span>
              </span>
              {isCustomPhoto && !uploading && (
                <span className="avatarGalleryBadge" aria-hidden="true">
                  <Check size={12} strokeWidth={3} />
                </span>
              )}
            </button>

            {uploadErr && <p className="avatarGalleryError">{uploadErr}</p>}

            <div ref={listRef} className="avatarListScroller">
              {filteredCatalog.length === 0 ? (
                <p className="avatarEmptyText">Nessun avatar trovato per “{query}”.</p>
              ) : (
                filteredCatalog.map((group) => (
                  <div key={group.category} className="avatarCatSection">
                    <div className="avatarCatLabel">{group.category}</div>
                    <div className="avatarGrid">
                      {group.items.map((item) => (
                        <AvatarOptionTile
                          key={item.url}
                          name={item.name}
                          url={item.url}
                          selected={selectedUrl === item.url}
                          onPick={(u) => {
                            onSelect(u);
                            onClose();
                          }}
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
