import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, X } from 'lucide-react';
import { ExploreCustomIcon, HomeCustomIcon, LibraryCustomIcon, NewsGridIcon } from './Icons';
import type { NavTab } from '../types';

interface PillNavbarProps {
  activeTab: NavTab;
  libraryCount: number;
  hidden?: boolean;
  onSelect: (tab: NavTab) => void;
}

const PILL_ITEMS: { id: Exclude<NavTab, 'search'>; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'news', label: 'Novità' },
  { id: 'explore', label: 'Esplora' },
  { id: 'library', label: 'Libreria' },
];

export const PillNavbar = React.memo(function PillNavbar({
  activeTab,
  libraryCount,
  hidden = false,
  onSelect,
}: PillNavbarProps) {
  const activePillIdx = PILL_ITEMS.findIndex((item) => item.id === activeTab);
  const isSearchActive = activeTab === 'search';

  const navRef = useRef<HTMLElement | null>(null);
  const wasHiddenRef = useRef(hidden);
  const lastPillIdxRef = useRef(0);
  const prevTabRef = useRef<NavTab>(activeTab);
  const cameFromSearch = prevTabRef.current === 'search' && !isSearchActive;

  if (activePillIdx >= 0) {
    lastPillIdxRef.current = activePillIdx;
  }
  const sliderIdx = activePillIdx >= 0 ? activePillIdx : lastPillIdxRef.current;

  useEffect(() => {
    prevTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    const wasHidden = wasHiddenRef.current;
    wasHiddenRef.current = hidden;
    if (wasHidden && !hidden && navRef.current) {
      const el = navRef.current;
      el.style.opacity = '0.998';
      const raf = window.requestAnimationFrame(() => {
        el.style.opacity = '';
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [hidden]);

  return (
    <div className={`pillNavWrap${hidden ? ' isHidden' : ''}`}>
      <div className="pillDockRow">
        <nav
          ref={navRef}
          className="pillNav"
          aria-label="Navigazione principale"
          style={{ '--active-idx': sliderIdx } as React.CSSProperties}
        >
          <span
            className={`pillNavSlider${activePillIdx === -1 ? ' isOff' : ''}${
              cameFromSearch ? ' fromSearch' : ''
            }`}
            aria-hidden="true"
          />

          {PILL_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            const hasDot = item.id === 'library' && libraryCount > 0 && !isActive;

            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={`pillNavItem${isActive ? ' active' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                <span className="pillNavIconWrap">
                  {item.id === 'home' && <HomeCustomIcon active={isActive} size={20} />}
                  {item.id === 'news' && <NewsGridIcon active={isActive} size={19.5} />}
                  {item.id === 'explore' && <ExploreCustomIcon active={isActive} size={20} />}
                  {item.id === 'library' && <LibraryCustomIcon active={isActive} size={19.5} />}
                  {hasDot && <span className="pillIconDot" aria-hidden="true" />}
                </span>
                <span className="pillNavLabel" aria-hidden={!isActive}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Detached Circular Search FAB on the right (iOS 26 Liquid Glass style) */}
        <button
          type="button"
          className={`searchFab${isSearchActive ? ' active' : ''}`}
          aria-label={isSearchActive ? 'Chiudi ricerca' : 'Cerca'}
          aria-current={isSearchActive ? 'page' : undefined}
          onClick={() =>
            onSelect(isSearchActive ? PILL_ITEMS[lastPillIdxRef.current]?.id || 'home' : 'search')
          }
        >
          <span className="searchFabIcon">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={isSearchActive ? 'fab-close' : 'fab-search'}
                initial={{ opacity: 0, scale: 0.65, rotate: isSearchActive ? -45 : 45 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.65, rotate: isSearchActive ? 45 : -45 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {isSearchActive ? (
                  <X size={21} strokeWidth={2.3} />
                ) : (
                  <Search size={21} strokeWidth={2.15} />
                )}
              </motion.span>
            </AnimatePresence>
          </span>
        </button>
      </div>
    </div>
  );
});
