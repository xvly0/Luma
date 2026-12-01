import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Search, Trash2, X } from 'lucide-react';
import { AVATAR_CATALOG } from '../data/avatarCatalog';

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
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');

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
    return () => {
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

            <div ref={listRef} className="avatarListScroller">
              {filteredCatalog.length === 0 ? (
                <p className="avatarEmptyText">Nessun avatar trovato per “{query}”.</p>
              ) : (
                filteredCatalog.map((group) => (
                  <div key={group.category} className="avatarCatSection">
                    <div className="avatarCatLabel">{group.category}</div>
                    <div className="avatarGrid">
                      {group.items.map((item) => {
                        const isSelected = selectedUrl === item.url;
                        return (
                          <button
                            key={item.url}
                            type="button"
                            className={`avatarOptBtn${isSelected ? ' selected' : ''}`}
                            title={item.name}
                            aria-label={`Seleziona ${item.name}`}
                            onClick={() => {
                              onSelect(item.url);
                              onClose();
                            }}
                          >
                            <img
                              src={item.url}
                              alt={item.name}
                              className="avatarOptImg"
                              loading="lazy"
                              decoding="async"
                              draggable={false}
                            />
                            {isSelected && (
                              <span className="avatarOptCheck" aria-hidden="true">
                                <Check size={12} strokeWidth={3} />
                              </span>
                            )}
                          </button>
                        );
                      })}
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
