import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, AnimatePresence, motion } from 'framer-motion';
import { Check, Crown, Loader2, LogIn, Pencil, User, Users, X } from 'lucide-react';
import {
  createWatchPartyRoom,
  extractRoomCode,
  fetchWatchPartyRoom,
  getOrCreatePeerId,
  toPartyMedia,
} from '../utils/watchParty';
import { useCachedAvatarSrc } from '../utils/avatarCache';
import { registerBackHandler } from '../utils/backGuard';
import { useLiquidModalSpring } from '../utils/useLiquidModalSpring';
import { LiquidButton, LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import type {
  PlaybackRequest,
  WatchPartyMedia,
  WatchPartyRoomSnapshot,
  WatchPartySession,
} from '../types';
import type { SocialFriend } from '../utils/social';

interface WatchPartyModalProps {
  open: boolean;
  targetRequest: PlaybackRequest | null;
  inviteCode?: string | null;
  profileName: string;
  profileNameColor?: string;
  profileAvatar: string;
  defaultAllowAllControls?: boolean;
  friends?: SocialFriend[];
  onInviteFriends?: (
    friendIds: string[],
    roomCode: string,
    media: WatchPartyMedia
  ) => Promise<void> | void;
  onOpenProfileSettings: () => void;
  onClose: () => void;
  onStartParty: (playback: PlaybackRequest, session: WatchPartySession) => void;
}

type ModalTab = 'create' | 'join';

export function WatchPartyModal({
  open,
  targetRequest,
  inviteCode,
  profileName,
  profileNameColor = '',
  profileAvatar,
  defaultAllowAllControls = false,
  friends = [],
  onInviteFriends,
  onOpenProfileSettings,
  onClose,
  onStartParty,
}: WatchPartyModalProps) {
  const lg = useMobileLiquidGlass();
  const modalSpring = useLiquidModalSpring(open, lg.enabled);
  const isInviteFlow = Boolean(inviteCode);
  const initialTab: ModalTab = isInviteFlow ? 'join' : targetRequest ? 'create' : 'join';
  const [wasOpen, setWasOpen] = useState(open);
  const [tab, setTab] = useState<ModalTab>(initialTab);
  const [allowAllControls, setAllowAllControls] = useState(defaultAllowAllControls);
  const [joinInput, setJoinInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedFriendIds, setSelectedFriendIds] = useState<string[]>([]);

  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteRoom, setInviteRoom] = useState<{
    room: WatchPartyRoomSnapshot;
    membersCount: number;
  } | null>(null);

  const bodyAnimRef = useRef<HTMLDivElement>(null);
  const bodyMeasureRef = useRef<HTMLDivElement>(null);
  const pendingFromHeightRef = useRef<number | null>(null);
  const heightAnimCtrlRef = useRef<{ stop: () => void } | null>(null);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      pendingFromHeightRef.current = null;
      heightAnimCtrlRef.current?.stop();
      setTab(initialTab);
      setAllowAllControls(defaultAllowAllControls);
      setErrorMsg('');
      setSubmitting(false);
      setSelectedFriendIds([]);
      setJoinInput(inviteCode ? extractRoomCode(inviteCode) : '');
      if (!inviteCode) setInviteRoom(null);
    }
  }

  const handleSwitchTab = (nextTab: ModalTab) => {
    if (nextTab === tab) return;
    const animEl = bodyAnimRef.current;
    if (animEl) {
      heightAnimCtrlRef.current?.stop();
      pendingFromHeightRef.current = Math.ceil(animEl.offsetHeight);
    }
    setTab(nextTab);
    setErrorMsg('');
  };

  useLayoutEffect(() => {
    if (!open) {
      pendingFromHeightRef.current = null;
      heightAnimCtrlRef.current?.stop();
      return;
    }
    const fromH = pendingFromHeightRef.current;
    if (fromH === null) return;
    pendingFromHeightRef.current = null;

    const animEl = bodyAnimRef.current;
    const measureEl = bodyMeasureRef.current;
    if (!animEl || !measureEl) return;

    animEl.style.height = 'auto';
    const toH = Math.ceil(measureEl.offsetHeight);
    if (toH <= 0 || Math.abs(toH - fromH) < 2) {
      animEl.style.height = '';
      animEl.style.overflow = '';
      return;
    }

    animEl.style.overflow = 'hidden';
    animEl.style.height = `${fromH}px`;
    const ctrl = animate(
      animEl,
      { height: [`${fromH}px`, `${toH}px`] },
      { duration: 0.34, ease: [0.22, 1, 0.36, 1] }
    );
    heightAnimCtrlRef.current = ctrl;
    ctrl.then(() => {
      if (heightAnimCtrlRef.current === ctrl && bodyAnimRef.current) {
        bodyAnimRef.current.style.height = '';
        bodyAnimRef.current.style.overflow = '';
      }
    });
  }, [open, tab]);

  useEffect(() => {
    if (!open || !inviteCode) return;
    const ctrl = new AbortController();
    setInviteLoading(true);
    setInviteRoom(null);
    setErrorMsg('');
    fetchWatchPartyRoom(inviteCode, ctrl.signal)
      .then((res) => {
        setInviteRoom({ room: res.room, membersCount: res.membersCount });
        setInviteLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setErrorMsg(err instanceof Error ? err.message : 'Stanza non trovata');
        setInviteLoading(false);
      });
    return () => ctrl.abort();
  }, [open, inviteCode]);

  // Lock background scroll cleanly WITHOUT mutating body overflow (prevents Windows scrollbar jump!)
  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const blockTouchScroll = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.partyModalCard')) return;
      e.preventDefault();
    };
    const blockWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.partyModalCard')) return;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKey);
    document.addEventListener('touchmove', blockTouchScroll, { passive: false });
    document.addEventListener('wheel', blockWheel, { passive: false });
    const unregBack = registerBackHandler(onClose);
    return () => {
      unregBack();
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('touchmove', blockTouchScroll);
      document.removeEventListener('wheel', blockWheel);
    };
  }, [open, onClose]);

  const displayProfileName = profileName.trim() || 'Ospite';
  const cachedProfileAvatar = useCachedAvatarSrc(profileAvatar);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetRequest || submitting) return;
    const finalName = profileName.trim() || 'Host';
    const peerId = getOrCreatePeerId();

    setSubmitting(true);
    setErrorMsg('');
    try {
      const mediaPayload = toPartyMedia(targetRequest);
      const created = await createWatchPartyRoom({
        media: mediaPayload,
        hostId: peerId,
        allowAllControls,
        initialPosition: targetRequest.resumeAt || 0,
      });

      if (selectedFriendIds.length > 0 && onInviteFriends) {
        Promise.resolve(onInviteFriends(selectedFriendIds, created.code, mediaPayload)).catch(
          () => {}
        );
      }

      onStartParty(targetRequest, {
        code: created.code,
        peerId,
        peerName: finalName,
        peerColor: profileNameColor || '',
        peerAvatar: profileAvatar || '',
        hostId: created.hostId,
        allowAllControls,
        isCreator: true,
        initialPlaying: false,
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore nella creazione della stanza');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const code = extractRoomCode(joinInput || inviteCode || '');
    if (code.length < 4) {
      setErrorMsg('Inserisci un codice stanza valido (es. HK2AK)');
      return;
    }

    const finalName = profileName.trim() || 'Ospite';
    const peerId = getOrCreatePeerId();

    setSubmitting(true);
    setErrorMsg('');
    try {
      const info = inviteRoom && inviteRoom.room.code === code
        ? { room: inviteRoom.room }
        : await fetchWatchPartyRoom(code);

      const m = info.room.media;
      const playback: PlaybackRequest = {
        titleId: m.titleId,
        slug: m.slug,
        titleName: m.titleName,
        type: m.type,
        cover: m.cover,
        year: m.year,
        seasonNumber: m.seasonNumber,
        episode: m.episode,
        resumeAt: info.room.position || 0,
      };

      onStartParty(playback, {
        code: info.room.code,
        peerId,
        peerName: finalName,
        peerColor: profileNameColor || '',
        peerAvatar: profileAvatar || '',
        hostId: info.room.hostId,
        allowAllControls: info.room.allowAllControls,
        isCreator: false,
        initialPlaying: Boolean(info.room.playing),
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Stanza non trovata o scaduta');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleInviteFriend = (uid: string) => {
    setSelectedFriendIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const renderFriendInvitePicker = () => {
    if (!friends.length || !onInviteFriends) return null;
    const sorted = [...friends].sort((a, b) => {
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return (
      <div className="partyField">
        <span className="partyFieldLabel">
          Invita amici{selectedFriendIds.length > 0 ? ` (${selectedFriendIds.length})` : ''}
        </span>
        <div className="partyFriendChipStrip">
          {sorted.map((f) => {
            const picked = selectedFriendIds.includes(f.userId);
            return (
              <button
                key={f.userId}
                type="button"
                className={`partyFriendChip tapScaleBtn${picked ? ' isSelected' : ''}`}
                onClick={() => toggleInviteFriend(f.userId)}
              >
                <span className={`partyFriendDot${f.online ? ' isOnline' : ''}`} aria-hidden="true" />
                <span className="partyFriendChipName">{f.name}</span>
                {picked && <Check size={12.5} strokeWidth={2.6} />}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderProfileStrip = () => (
    <div className="partyProfileStrip">
      <span className={`partyProfileAvatar${profileAvatar ? ' hasImg' : ''}`}>
        {profileAvatar ? (
          <img
            src={cachedProfileAvatar}
            alt={displayProfileName}
            className="partyProfileAvatarImg"
            loading="eager"
            decoding="sync"
          />
        ) : profileName.trim() ? (
          <span>{displayProfileName.slice(0, 1).toUpperCase()}</span>
        ) : (
          <User size={15} />
        )}
      </span>
      <div className="partyProfileMeta">
        <span
          className="partyProfileName"
          style={profileNameColor ? { color: profileNameColor } : undefined}
        >
          {displayProfileName}
        </span>
        <span className="partyProfileHint">Profilo dalle Impostazioni</span>
      </div>
      <button
        type="button"
        className="partyProfileEditBtn tapScaleBtn"
        onClick={onOpenProfileSettings}
      >
        <Pencil size={12} />
        <span>Modifica</span>
      </button>
    </div>
  );

  const previewMedia = isInviteFlow ? inviteRoom?.room.media : targetRequest;

  if (lg.enabled) {
    if (!modalSpring.mounted) return null;

    return (
      <div
        className="partyModalOverlay isLiquidGlass"
        role="dialog"
        aria-modal="true"
        aria-label="Watch Party"
        style={{ pointerEvents: open ? 'auto' : 'none' }}
        onClick={(e) => {
          if (e.target === e.currentTarget && open) onClose();
        }}
      >
        <div
          ref={modalSpring.scrimRef}
          className="lumaDialogScrim"
          onClick={() => {
            if (open) onClose();
          }}
          aria-hidden="true"
        />

        <div className="partyModalCard isLiquidGlass">
          {(() => {
            const modalInner = (
              <>
            <div className="partyModalHeader">
              <div className="partyModalHeading">
                <span className="partyModalBadgeIcon" aria-hidden="true">
                  <Users size={16} strokeWidth={2.1} />
                </span>
                <div>
                  <h2 className="partyModalTitle">
                    {isInviteFlow
                      ? 'Invito Watch Party'
                      : !targetRequest
                        ? 'Unisciti al Watch Party'
                        : 'Watch Party'}
                  </h2>
                  <p className="partyModalSub">
                    {isInviteFlow
                      ? `Stanza ${extractRoomCode(inviteCode || '')}`
                      : !targetRequest
                        ? 'Inserisci il codice della stanza'
                        : 'Guarda sincronizzato con gli amici'}
                  </p>
                </div>
              </div>
              {lg.enabled ? (
                <LiquidButton
                  shape="circle"
                  size="sm"
                  variant="clear"
                  theme="dark"
                  blur={2}
                  refractionHeight={8}
                  refractionAmount={14}
                  className="lumaModalCloseGlassBtn"
                  onClick={onClose}
                  aria-label="Chiudi"
                  icon={<X size={17} strokeWidth={2.2} />}
                />
              ) : (
                <button
                  type="button"
                  className="partyModalCloseBtn tapScaleBtn"
                  onClick={onClose}
                  aria-label="Chiudi"
                >
                  <X size={18} strokeWidth={2.2} />
                </button>
              )}
            </div>

            {!isInviteFlow && targetRequest && (
              <div className="partyModalTabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'create'}
                  className={`partyModalTabBtn${tab === 'create' ? ' active' : ''}`}
                  onClick={() => handleSwitchTab('create')}
                >
                  {tab === 'create' && (
                    <motion.span
                      layoutId="partyModalTabPill"
                      className="partyModalTabBg"
                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                    />
                  )}
                  <span style={{ position: 'relative', zIndex: 1 }}>Crea stanza</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'join'}
                  className={`partyModalTabBtn${tab === 'join' ? ' active' : ''}`}
                  onClick={() => handleSwitchTab('join')}
                >
                  {tab === 'join' && (
                    <motion.span
                      layoutId="partyModalTabPill"
                      className="partyModalTabBg"
                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                    />
                  )}
                  <span style={{ position: 'relative', zIndex: 1 }}>Unisciti</span>
                </button>
              </div>
            )}

            <div
              ref={bodyAnimRef}
              className="partyModalBodyAnim"
              style={{ position: 'relative' }}
            >
              <div ref={bodyMeasureRef} className="partyModalBodyMeasure">
                <AnimatePresence mode="popLayout" initial={false}>
                  {tab === 'create' && targetRequest ? (
                    <motion.form
                      key="party-tab-create"
                      className="partyModalForm"
                      onSubmit={handleCreate}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -10 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    >
                  <div className="partyPreviewCard">
                    {targetRequest.cover && (
                      <img src={targetRequest.cover} alt="" className="partyPreviewThumb" />
                    )}
                    <div className="partyPreviewMeta">
                      <div className="partyPreviewTitle">{targetRequest.titleName}</div>
                      <div className="partyPreviewSub">
                        {targetRequest.type === 'tv' && targetRequest.episode
                          ? `Stagione ${targetRequest.seasonNumber || 1} · Ep. ${targetRequest.episode.number}`
                          : targetRequest.year || 'Film'}
                      </div>
                    </div>
                  </div>

                  {renderProfileStrip()}

                  <div className="partyField">
                    <span className="partyFieldLabel">Controlli riproduzione</span>
                    <div className="partyPermRow">
                      <button
                        type="button"
                        className={`partyPermChip${!allowAllControls ? ' active' : ''}`}
                        onClick={() => setAllowAllControls(false)}
                      >
                        {!allowAllControls && (
                          <motion.span
                            layoutId="partyPermPill"
                            className="partyPermPillBg"
                            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                          />
                        )}
                        <span className="partyPermContent">
                          <Crown size={14} />
                          <span>Solo Host</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`partyPermChip${allowAllControls ? ' active' : ''}`}
                        onClick={() => setAllowAllControls(true)}
                      >
                        {allowAllControls && (
                          <motion.span
                            layoutId="partyPermPill"
                            className="partyPermPillBg"
                            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                          />
                        )}
                        <span className="partyPermContent">
                          <Users size={14} />
                          <span>Tutti</span>
                        </span>
                      </button>
                    </div>
                  </div>

                  {renderFriendInvitePicker()}

                  <AnimatePresence>
                    {errorMsg && (
                      <motion.p
                        key="create-err"
                        className="partyModalError"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        {errorMsg}
                      </motion.p>
                    )}
                  </AnimatePresence>

                  {lg.enabled ? (
                    <LiquidButton
                      type="submit"
                      variant="tinted"
                      tint={lg.primaryTint}
                      theme="dark"
                      shape="capsule"
                      size="lg"
                      fullWidth
                      blur={Math.max(1.5, lg.blur * 0.6)}
                      refractionHeight={12}
                      refractionAmount={Math.min(24, lg.refraction)}
                      chromaticAberration={lg.chromatic ? 0.5 : 0}
                      disabled={submitting}
                      className="lumaPartySubmitGlassBtn"
                      style={{ color: lg.primaryTintText }}
                      icon={
                        submitting ? (
                          <Loader2 size={18} className="spinSlow" />
                        ) : (
                          <Users size={18} strokeWidth={2.2} />
                        )
                      }
                    >
                      <span>{submitting ? 'Creazione stanza…' : 'Avvia Watch Party'}</span>
                    </LiquidButton>
                  ) : (
                    <button
                      type="submit"
                      className="btnPrimaryWhite partySubmitBtn tapScaleBtn"
                      disabled={submitting}
                    >
                      {submitting ? (
                        <Loader2 size={18} className="spinSlow" />
                      ) : (
                        <Users size={18} strokeWidth={2.2} />
                      )}
                      <span>{submitting ? 'Creazione stanza…' : 'Avvia Watch Party'}</span>
                    </button>
                  )}
                </motion.form>
                  ) : (
                    <motion.form
                      key="party-tab-join"
                      className="partyModalForm"
                      onSubmit={handleJoin}
                      initial={{ opacity: 0, x: 10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    >
                  <AnimatePresence mode="wait">
                    {isInviteFlow && inviteLoading && (
                      <motion.div
                        key="invite-skel"
                        className="partyPreviewCard"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18 }}
                      >
                        <div className="partyPreviewThumb skeleton" />
                        <div className="partyPreviewMeta" style={{ gap: 6 }}>
                          <div className="skeleton" style={{ height: 14, width: '68%', borderRadius: 6 }} />
                          <div className="skeleton" style={{ height: 11, width: '44%', borderRadius: 5 }} />
                        </div>
                      </motion.div>
                    )}

                    {isInviteFlow && !inviteLoading && previewMedia && (
                      <motion.div
                        key="invite-ready"
                        className="partyPreviewCard"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                      >
                        {previewMedia.cover && (
                          <img src={previewMedia.cover} alt="" className="partyPreviewThumb" />
                        )}
                        <div className="partyPreviewMeta">
                          <div className="partyPreviewTitle">{previewMedia.titleName}</div>
                          <div className="partyPreviewSub">
                            {previewMedia.type === 'tv' && previewMedia.episode
                              ? `S${previewMedia.seasonNumber || 1} · Ep. ${previewMedia.episode.number}`
                              : previewMedia.year || 'Film'}
                            {inviteRoom ? ` · ${inviteRoom.membersCount} online` : ''}
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {renderProfileStrip()}

                  {!isInviteFlow && (
                    <label className="partyField">
                      <span className="partyFieldLabel">Codice stanza</span>
                      <input
                        type="text"
                        className="partyInput partyCodeInput"
                        placeholder="Es. HK2AK"
                        value={joinInput}
                        onChange={(e) => setJoinInput(e.target.value)}
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    </label>
                  )}

                  <AnimatePresence>
                    {errorMsg && (
                      <motion.p
                        key="join-err"
                        className="partyModalError"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                      >
                        {errorMsg}
                      </motion.p>
                    )}
                  </AnimatePresence>

                  {lg.enabled ? (
                    <LiquidButton
                      type="submit"
                      variant="tinted"
                      tint={lg.primaryTint}
                      theme="dark"
                      shape="capsule"
                      size="lg"
                      fullWidth
                      blur={Math.max(1.5, lg.blur * 0.6)}
                      refractionHeight={12}
                      refractionAmount={Math.min(24, lg.refraction)}
                      chromaticAberration={lg.chromatic ? 0.5 : 0}
                      disabled={submitting || (isInviteFlow && (inviteLoading || !inviteRoom))}
                      className="lumaPartySubmitGlassBtn"
                      style={{ color: lg.primaryTintText }}
                      icon={
                        submitting ? (
                          <Loader2 size={18} className="spinSlow" />
                        ) : (
                          <LogIn size={18} strokeWidth={2.2} />
                        )
                      }
                    >
                      <span>{submitting ? 'Connessione…' : 'Entra nella stanza'}</span>
                    </LiquidButton>
                  ) : (
                    <button
                      type="submit"
                      className="btnPrimaryWhite partySubmitBtn tapScaleBtn"
                      disabled={submitting || (isInviteFlow && (inviteLoading || !inviteRoom))}
                    >
                      {submitting ? (
                        <Loader2 size={18} className="spinSlow" />
                      ) : (
                        <LogIn size={18} strokeWidth={2.2} />
                      )}
                      <span>{submitting ? 'Connessione…' : 'Entra nella stanza'}</span>
                    </button>
                  )}
                </motion.form>
              )}
                </AnimatePresence>
              </div>
            </div>
                </>
              );

            return (
              <LiquidGlassSurface
                ref={modalSpring.surfaceRef}
                preset="dialog"
                variant="regular"
                theme="dark"
                shape="rounded-rect"
                cornerRadius={32}
                blur={8}
                refractionHeight={24}
                refractionAmount={48}
                depthEffect={1.0}
                surfaceColor="rgba(18, 18, 18, 0.40)"
                highlight={{ style: 'plain', width: 0.65, blurRadius: 0.25, alpha: 0.38 }}
                chromaticAberration={lg.chromatic ? 0.35 : 0}
                initialSize={{ width: 356, height: 420 }}
                className="lumaModalGlassSurface"
              >
                {modalInner}
              </LiquidGlassSurface>
            );
          })()}
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="watch-party-modal-classic"
          className="partyModalOverlay"
          role="dialog"
          aria-modal="true"
          aria-label="Watch Party"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            className="partyModalCard"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
              <div className="partyModalHeader">
                <div className="partyModalHeading">
                  <span className="partyModalBadgeIcon" aria-hidden="true">
                    <Users size={16} strokeWidth={2.1} />
                  </span>
                  <div>
                    <h2 className="partyModalTitle">
                      {isInviteFlow
                        ? 'Invito Watch Party'
                        : !targetRequest
                          ? 'Unisciti al Watch Party'
                          : 'Watch Party'}
                    </h2>
                    <p className="partyModalSub">
                      {isInviteFlow
                        ? `Stanza ${extractRoomCode(inviteCode || '')}`
                        : !targetRequest
                          ? 'Inserisci il codice della stanza'
                          : 'Guarda sincronizzato con gli amici'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="partyModalCloseBtn tapScaleBtn"
                  onClick={onClose}
                  aria-label="Chiudi"
                >
                  <X size={18} strokeWidth={2.2} />
                </button>
              </div>

              {!isInviteFlow && targetRequest && (
                <div className="partyModalTabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'create'}
                    className={`partyModalTabBtn${tab === 'create' ? ' active' : ''}`}
                    onClick={() => handleSwitchTab('create')}
                  >
                    {tab === 'create' && (
                      <motion.span
                        layoutId="partyModalTabPill"
                        className="partyModalTabBg"
                        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                      />
                    )}
                    <span style={{ position: 'relative', zIndex: 1 }}>Crea stanza</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'join'}
                    className={`partyModalTabBtn${tab === 'join' ? ' active' : ''}`}
                    onClick={() => handleSwitchTab('join')}
                  >
                    {tab === 'join' && (
                      <motion.span
                        layoutId="partyModalTabPill"
                        className="partyModalTabBg"
                        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                      />
                    )}
                    <span style={{ position: 'relative', zIndex: 1 }}>Unisciti</span>
                  </button>
                </div>
              )}

              <div
                ref={bodyAnimRef}
                className="partyModalBodyAnim"
                style={{ position: 'relative' }}
              >
                <div ref={bodyMeasureRef} className="partyModalBodyMeasure">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {tab === 'create' && targetRequest ? (
                      <motion.form
                        key="party-tab-create-classic"
                        className="partyModalForm"
                        onSubmit={handleCreate}
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -10 }}
                        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <div className="partyPreviewCard">
                          {targetRequest.cover && (
                            <img src={targetRequest.cover} alt="" className="partyPreviewThumb" />
                          )}
                          <div className="partyPreviewMeta">
                            <div className="partyPreviewTitle">{targetRequest.titleName}</div>
                            <div className="partyPreviewSub">
                              {targetRequest.type === 'tv' && targetRequest.episode
                                ? `Stagione ${targetRequest.seasonNumber || 1} · Ep. ${targetRequest.episode.number}`
                                : targetRequest.year || 'Film'}
                            </div>
                          </div>
                        </div>

                        {renderProfileStrip()}

                        <div className="partyField">
                          <span className="partyFieldLabel">Controlli riproduzione</span>
                          <div className="partyPermRow">
                            <button
                              type="button"
                              className={`partyPermChip${!allowAllControls ? ' active' : ''}`}
                              onClick={() => setAllowAllControls(false)}
                            >
                              {!allowAllControls && (
                                <motion.span
                                  layoutId="partyPermPill"
                                  className="partyPermPillBg"
                                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                />
                              )}
                              <span className="partyPermContent">
                                <Crown size={14} />
                                <span>Solo Host</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              className={`partyPermChip${allowAllControls ? ' active' : ''}`}
                              onClick={() => setAllowAllControls(true)}
                            >
                              {allowAllControls && (
                                <motion.span
                                  layoutId="partyPermPill"
                                  className="partyPermPillBg"
                                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                />
                              )}
                              <span className="partyPermContent">
                                <Users size={14} />
                                <span>Tutti</span>
                              </span>
                            </button>
                          </div>
                        </div>

                        {renderFriendInvitePicker()}

                        <AnimatePresence>
                          {errorMsg && (
                            <motion.p
                              key="create-err-classic"
                              className="partyModalError"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2 }}
                            >
                              {errorMsg}
                            </motion.p>
                          )}
                        </AnimatePresence>

                        <button
                          type="submit"
                          className="btnPrimaryWhite partySubmitBtn tapScaleBtn"
                          disabled={submitting}
                        >
                          {submitting ? (
                            <Loader2 size={18} className="spinSlow" />
                          ) : (
                            <Users size={18} strokeWidth={2.2} />
                          )}
                          <span>{submitting ? 'Creazione stanza…' : 'Avvia Watch Party'}</span>
                        </button>
                      </motion.form>
                    ) : (
                      <motion.form
                        key="party-tab-join-classic"
                        className="partyModalForm"
                        onSubmit={handleJoin}
                        initial={{ opacity: 0, x: 10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <AnimatePresence mode="wait">
                          {isInviteFlow && inviteLoading && (
                            <motion.div
                              key="invite-skel-classic"
                              className="partyPreviewCard"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.18 }}
                            >
                              <div className="partyPreviewThumb skeleton" />
                              <div className="partyPreviewMeta" style={{ gap: 6 }}>
                                <div className="skeleton" style={{ height: 14, width: '68%', borderRadius: 6 }} />
                                <div className="skeleton" style={{ height: 11, width: '44%', borderRadius: 5 }} />
                              </div>
                            </motion.div>
                          )}

                          {isInviteFlow && !inviteLoading && previewMedia && (
                            <motion.div
                              key="invite-ready-classic"
                              className="partyPreviewCard"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                            >
                              {previewMedia.cover && (
                                <img src={previewMedia.cover} alt="" className="partyPreviewThumb" />
                              )}
                              <div className="partyPreviewMeta">
                                <div className="partyPreviewTitle">{previewMedia.titleName}</div>
                                <div className="partyPreviewSub">
                                  {previewMedia.type === 'tv' && previewMedia.episode
                                    ? `S${previewMedia.seasonNumber || 1} · Ep. ${previewMedia.episode.number}`
                                    : previewMedia.year || 'Film'}
                                  {inviteRoom ? ` · ${inviteRoom.membersCount} online` : ''}
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {renderProfileStrip()}

                        {!isInviteFlow && (
                          <label className="partyField">
                            <span className="partyFieldLabel">Codice stanza</span>
                            <input
                              type="text"
                              className="partyInput partyCodeInput"
                              placeholder="Es. HK2AK"
                              value={joinInput}
                              onChange={(e) => setJoinInput(e.target.value)}
                              autoCapitalize="characters"
                              autoCorrect="off"
                              spellCheck={false}
                            />
                          </label>
                        )}

                        <AnimatePresence>
                          {errorMsg && (
                            <motion.p
                              key="join-err-classic"
                              className="partyModalError"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2 }}
                            >
                              {errorMsg}
                            </motion.p>
                          )}
                        </AnimatePresence>

                        <button
                          type="submit"
                          className="btnPrimaryWhite partySubmitBtn tapScaleBtn"
                          disabled={submitting || (isInviteFlow && (inviteLoading || !inviteRoom))}
                        >
                          {submitting ? (
                            <Loader2 size={18} className="spinSlow" />
                          ) : (
                            <LogIn size={18} strokeWidth={2.2} />
                          )}
                          <span>{submitting ? 'Connessione…' : 'Entra nella stanza'}</span>
                        </button>
                      </motion.form>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
