import React, { useEffect, useState } from 'react';
import { Settings, Users } from 'lucide-react';
import { VelaLogoMark } from './Icons';

interface TopHeaderProps {
  hidden?: boolean;
  onLogoClick: () => void;
  onOpenWatchParty: () => void;
  onOpenSettings: () => void;
}

export const TopHeader = React.memo(function TopHeader({
  hidden = false,
  onLogoClick,
  onOpenWatchParty,
  onOpenSettings,
}: TopHeaderProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        setScrolled(window.scrollY > 24);
        ticking = false;
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className={`topHeader${scrolled ? ' scrolled' : ''}${hidden ? ' isHidden' : ''}`}>
      <button
        type="button"
        className="brandWrap tapScaleBtn"
        onClick={onLogoClick}
        aria-label="Torna alla Home"
      >
        <VelaLogoMark size={28} />
        <span className="brandText">LUMA</span>
      </button>

      <div className="topHeaderRight">
        <button
          type="button"
          className="headerSettingsBtn tapScaleBtn"
          aria-label="Unisciti a un Watch Party"
          title="Watch Party"
          onClick={onOpenWatchParty}
        >
          <Users size={17.5} strokeWidth={1.95} />
        </button>

        <button
          type="button"
          className="headerSettingsBtn tapScaleBtn"
          aria-label="Impostazioni"
          title="Impostazioni"
          onClick={onOpenSettings}
        >
          <Settings size={18} strokeWidth={1.95} />
        </button>
      </div>
    </header>
  );
});
