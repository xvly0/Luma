import React, { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, X } from 'lucide-react';
import { ExploreCustomIcon, HomeCustomIcon, LibraryCustomIcon, NewsGridIcon } from './Icons';
import { LiquidBottomTabs, type LiquidTabItem } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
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
  const lg = useMobileLiquidGlass();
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

  const liquidTabItems = useMemo<LiquidTabItem[]>(() => {
    return PILL_ITEMS.map((item) => {
      const isActive = activeTab === item.id;
      const hasDot = item.id === 'library' && libraryCount > 0 && !isActive;
      let icon: React.ReactNode = null;
      if (item.id === 'home') icon = <HomeCustomIcon active={isActive} size={21} />;
      else if (item.id === 'news') icon = <NewsGridIcon active={isActive} size={20} />;
      else if (item.id === 'explore') icon = <ExploreCustomIcon active={isActive} size={21} />;
      else icon = <LibraryCustomIcon active={isActive} size={20} />;
      return {
        id: item.id,
        label: item.label,
        icon,
        badge: hasDot ? true : undefined,
      };
    });
  }, [activeTab, libraryCount]);

  if (lg.enabled) {
    const activeNonSearchId =
      activePillIdx >= 0
        ? PILL_ITEMS[activePillIdx].id
        : PILL_ITEMS[lastPillIdxRef.current]?.id || 'home';

    return (
      <div className={`pillNavWrap isLiquidGlass${hidden ? ' isHidden' : ''}`}>
        <div className="pillDockRow isLiquidGlass">
          <LiquidBottomTabs
            items={liquidTabItems}
            activeId={activeNonSearchId}
            onChange={(id) => onSelect(id as NavTab)}
            variant="regular"
            theme="dark"
            accentColor={lg.navActiveColor}
            barBlur={lg.blur}
            barRefractionAmount={lg.refraction}
            barSurfaceColor={lg.neutralSurface}
            chromaticAberration={lg.chromatic ? 0.75 : 0}
            showLabels
            ariaLabel="Navigazione principale"
            className={`lumaLiquidTabs${isSearchActive ? ' isSearchActive' : ''}`}
            fab={{
              label: isSearchActive ? 'Chiudi ricerca' : 'Cerca',
              active: isSearchActive,
              variant: isSearchActive ? 'tinted' : 'regular',
              tint: isSearchActive ? lg.primaryTint : undefined,
              surfaceColor: isSearchActive ? undefined : lg.neutralSurface,
              blur: isSearchActive ? Math.max(1.5, lg.blur * 0.6) : lg.blur,
              refractionAmount: lg.refraction,
              onClick: () =>
                onSelect(
                  isSearchActive ? PILL_ITEMS[lastPillIdxRef.current]?.id || 'home' : 'search'
                ),
              icon: (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={isSearchActive ? 'fab-close' : 'fab-search'}
                    initial={{ opacity: 0, scale: 0.65, rotate: isSearchActive ? -45 : 45 }}
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={{ opacity: 0, scale: 0.65, rotate: isSearchActive ? 45 : -45 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: isSearchActive ? lg.primaryTintText : '#ffffff',
                    }}
                  >
                    {isSearchActive ? (
                      <X size={21} strokeWidth={2.3} />
                    ) : (
                      <Search size={21} strokeWidth={2.15} />
                    )}
                  </motion.span>
                </AnimatePresence>
              ),
            }}
          />
        </div>
      </div>
    );
  }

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
