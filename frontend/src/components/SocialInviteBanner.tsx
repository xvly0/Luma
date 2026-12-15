import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bell, Play, UserPlus, X } from 'lucide-react';
import { LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import type { SocialInvite } from '../utils/social';

export interface LiveSocialBannerItem {
  id: string;
  kind: 'invite' | 'friend_request' | 'friend_accepted';
  title: string;
  body: string;
  cover?: string;
  invite?: SocialInvite;
}

interface SocialInviteBannerProps {
  banner: LiveSocialBannerItem | null;
  onAction: (banner: LiveSocialBannerItem) => void;
  onDismiss: () => void;
}

export function SocialInviteBanner({
  banner,
  onAction,
  onDismiss,
}: SocialInviteBannerProps) {
  const lg = useMobileLiquidGlass();

  const inner = banner ? (
    <div className="socialBannerRow">
      {banner.cover ? (
        <img src={banner.cover} alt="" className="socialBannerThumb" />
      ) : (
        <span className="socialBannerIcon" aria-hidden="true">
          {banner.kind === 'friend_request' ? <UserPlus size={17} /> : <Bell size={17} />}
        </span>
      )}
      <div className="socialBannerCopy">
        <div className="socialBannerTitle">{banner.title}</div>
        <div className="socialBannerBody">{banner.body}</div>
      </div>
      <button
        type="button"
        className="socialBannerCta tapScaleBtn"
        onClick={() => onAction(banner)}
      >
        {banner.kind === 'invite' && <Play size={12} fill="currentColor" />}
        <span>{banner.kind === 'invite' ? 'Entra' : 'Apri'}</span>
      </button>
      <button
        type="button"
        className="socialBannerClose tapScaleBtn"
        onClick={onDismiss}
        aria-label="Chiudi notifica"
      >
        <X size={14} />
      </button>
    </div>
  ) : null;

  return (
    <AnimatePresence>
      {banner && (
        <motion.div
          key={banner.id}
          className="socialBannerWrap"
          initial={{ opacity: 0, y: -24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -18, scale: 0.96 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          {lg.enabled ? (
            <LiquidGlassSurface
              variant="regular"
              theme="dark"
              shape="rounded-rect"
              cornerRadius={22}
              blur={Math.max(6, lg.blur)}
              refractionHeight={14}
              refractionAmount={Math.min(24, lg.refraction)}
              surfaceColor="rgba(18, 20, 28, 0.62)"
              chromaticAberration={lg.chromatic ? 0.45 : 0}
              className="socialBannerGlass"
            >
              {inner}
            </LiquidGlassSurface>
          ) : (
            <div className="socialBannerClassic">{inner}</div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
