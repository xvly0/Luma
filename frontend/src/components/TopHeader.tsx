import React, { useEffect, useState } from 'react';
import { Bell, Settings, Users } from 'lucide-react';
import { VelaLogoMark } from './Icons';
import { LiquidButton } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';

interface TopHeaderProps {
  hidden?: boolean;
  socialBadgeCount?: number;
  onLogoClick: () => void;
  onOpenSocial: () => void;
  onOpenWatchParty: () => void;
  onOpenSettings: () => void;
}

export const TopHeader = React.memo(function TopHeader({
  hidden = false,
  socialBadgeCount = 0,
  onLogoClick,
  onOpenSocial,
  onOpenWatchParty,
  onOpenSettings,
}: TopHeaderProps) {
  const lg = useMobileLiquidGlass();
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
        {lg.enabled ? (
          <>
            <span className="headerNotifBtnWrap">
              <LiquidButton
                shape="circle"
                size="sm"
                variant={scrolled ? 'regular' : 'clear'}
                theme="dark"
                blur={scrolled ? lg.blur : Math.min(2, lg.blur)}
                refractionHeight={10}
                refractionAmount={Math.min(22, lg.refraction)}
                surfaceColor={lg.controlSurface}
                chromaticAberration={lg.chromatic ? 0.45 : 0}
                className="lumaHeaderGlassBtn"
                aria-label="Amici e notifiche"
                title="Amici e notifiche"
                onClick={onOpenSocial}
                icon={<Bell size={17.5} strokeWidth={1.95} />}
              />
              {socialBadgeCount > 0 && (
                <span className="headerNotifBadge" aria-label={`${socialBadgeCount} notifiche`}>
                  {socialBadgeCount > 9 ? '9+' : socialBadgeCount}
                </span>
              )}
            </span>

            <LiquidButton
              shape="circle"
              size="sm"
              variant={scrolled ? 'regular' : 'clear'}
              theme="dark"
              blur={scrolled ? lg.blur : Math.min(2, lg.blur)}
              refractionHeight={10}
              refractionAmount={Math.min(22, lg.refraction)}
              surfaceColor={lg.controlSurface}
              chromaticAberration={lg.chromatic ? 0.45 : 0}
              className="lumaHeaderGlassBtn"
              aria-label="Unisciti a un Watch Party"
              title="Watch Party"
              onClick={onOpenWatchParty}
              icon={<Users size={17.5} strokeWidth={1.95} />}
            />

            <LiquidButton
              shape="circle"
              size="sm"
              variant={scrolled ? 'regular' : 'clear'}
              theme="dark"
              blur={scrolled ? lg.blur : Math.min(2, lg.blur)}
              refractionHeight={10}
              refractionAmount={Math.min(22, lg.refraction)}
              surfaceColor={lg.controlSurface}
              chromaticAberration={lg.chromatic ? 0.45 : 0}
              className="lumaHeaderGlassBtn"
              aria-label="Impostazioni"
              title="Impostazioni"
              onClick={onOpenSettings}
              icon={<Settings size={18} strokeWidth={1.95} />}
            />
          </>
        ) : (
          <>
            <span className="headerNotifBtnWrap">
              <button
                type="button"
                className="headerSettingsBtn tapScaleBtn"
                aria-label="Amici e notifiche"
                title="Amici e notifiche"
                onClick={onOpenSocial}
              >
                <Bell size={17.5} strokeWidth={1.95} />
              </button>
              {socialBadgeCount > 0 && (
                <span className="headerNotifBadge" aria-label={`${socialBadgeCount} notifiche`}>
                  {socialBadgeCount > 9 ? '9+' : socialBadgeCount}
                </span>
              )}
            </span>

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
          </>
        )}
      </div>
    </header>
  );
});
