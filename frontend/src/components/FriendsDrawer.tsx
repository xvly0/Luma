import React, { useEffect, useMemo, useRef, useState } from 'react';
import { animate, AnimatePresence, motion, useMotionValue, useTransform } from 'framer-motion';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  Film,
  Loader2,
  Play,
  Plus,
  Trash2,
  Tv,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import { useCachedAvatarSrc } from '../utils/avatarCache';
import {
  formatFriendCode,
  hasAndroidNotificationPermission,
  isAndroidApp,
  requestAndroidNotificationPermission,
  requestDesktopNotificationPermission,
  sanitizeFriendCodeInput,
  type SocialFriend,
  type SocialFriendRequest,
  type SocialInvite,
} from '../utils/social';
import { registerBackHandler } from '../utils/backGuard';

interface FriendsDrawerProps {
  open: boolean;
  initialTab?: 'notifications' | 'friends';
  friendCode: string;
  friends: SocialFriend[];
  requests: SocialFriendRequest[];
  invites: SocialInvite[];
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSendFriendRequest: (code: string) => Promise<{ accepted: boolean; targetName: string }>;
  onRespondRequest: (fromId: string, action: 'accept' | 'decline') => Promise<void>;
  onRemoveFriend: (friendId: string) => Promise<void>;
  onAcceptInvite: (invite: SocialInvite) => void;
  onDismissInvite: (inviteId: string) => void;
  onClearAllInvites: () => void;
}

function formatTimeAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'ora';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}g`;
}

function FriendAvatar({
  name,
  avatar,
  color,
  online,
  size = 'md',
}: {
  name: string;
  avatar: string;
  color: string;
  online?: boolean;
  size?: 'sm' | 'md';
}) {
  const src = useCachedAvatarSrc(avatar);
  const initial = (name.trim() || 'O').slice(0, 1).toUpperCase();
  return (
    <span className={`socialAvatarWrap${size === 'sm' ? ' isSm' : ''}`}>
      {src ? (
        <img src={src} alt={name} className="socialAvatarImg" />
      ) : (
        <span
          className="socialAvatarFallback"
          style={color ? { background: `${color}28`, color } : undefined}
        >
          {initial}
        </span>
      )}
      {online !== undefined && (
        <span
          className={`socialOnlineDot${online ? ' isOnline' : ''}`}
          aria-label={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}

export function FriendsDrawer({
  open,
  initialTab = 'notifications',
  friendCode,
  friends,
  requests,
  invites,
  loading,
  onClose,
  onRefresh,
  onSendFriendRequest,
  onRespondRequest,
  onRemoveFriend,
  onAcceptInvite,
  onDismissInvite,
  onClearAllInvites,
}: FriendsDrawerProps) {
  const lg = useMobileLiquidGlass();
  const [tab, setTab] = useState<'notifications' | 'friends'>(initialTab);
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ id: number; kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [notifBlocked, setNotifBlocked] = useState(false);

  const prevOpenRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const feedbackTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const confirmRemoveTimerRef = useRef<number | null>(null);

  const [offscreenY, setOffscreenY] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(540, Math.round(window.innerHeight * 0.88)) : 680
  );
  const sheetY = useMotionValue(offscreenY);
  const scrimOpacity = useTransform(sheetY, [0, offscreenY], [1, 0]);

  useEffect(() => {
    const onResize = () => {
      setOffscreenY(Math.max(540, Math.round(window.innerHeight * 0.88)));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocity: number;
  }>({
    active: false,
    pointerId: -1,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });

  const incomingRequests = useMemo(
    () => requests.filter((r) => r.direction === 'incoming'),
    [requests]
  );
  const outgoingRequests = useMemo(
    () => requests.filter((r) => r.direction === 'outgoing'),
    [requests]
  );
  const notifCount = invites.length + incomingRequests.length;
  const onlineCount = useMemo(() => friends.filter((f) => f.online).length, [friends]);

  const showFeedback = (kind: 'ok' | 'err', text: string) => {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setFeedback({ id: Date.now(), kind, text });
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
      if (confirmRemoveTimerRef.current) window.clearTimeout(confirmRemoveTimerRef.current);
    };
  }, []);

  // Only reset sheet state on the closed -> open transition (never mid-session!)
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open || wasOpen) return;

    setTab(initialTab);
    setFeedback(null);
    setConfirmRemoveId(null);
    dragStateRef.current.active = false;
    onRefreshRef.current();

    if (isAndroidApp()) {
      setNotifBlocked(!hasAndroidNotificationPermission());
    } else {
      requestDesktopNotificationPermission();
      setNotifBlocked(
        typeof Notification !== 'undefined' && Notification.permission === 'denied'
      );
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onPerm = (e: Event) => {
      setNotifBlocked(!Boolean((e as CustomEvent<boolean>).detail));
    };
    window.addEventListener('luma-notif-permission', onPerm);
    return () => window.removeEventListener('luma-notif-permission', onPerm);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    return registerBackHandler(() => {
      onClose();
      return true;
    });
  }, [open, onClose]);

  const handleCopyCode = async () => {
    if (!friendCode) return;
    const formatted = formatFriendCode(friendCode);
    try {
      await navigator.clipboard.writeText(formatted);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = formatted;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    if (copiedTimerRef.current) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeFriendCodeInput(codeInput);
    if (clean.length !== 6) {
      showFeedback('err', 'Codice non valido (6 caratteri)');
      return;
    }
    if (friendCode && clean === sanitizeFriendCodeInput(friendCode)) {
      showFeedback('err', 'Non puoi aggiungere te stesso');
      return;
    }
    setBusyAction('add');
    setFeedback(null);
    try {
      const res = await onSendFriendRequest(clean);
      setCodeInput('');
      showFeedback(
        'ok',
        res.accepted
          ? `${res.targetName} ora è nei tuoi amici`
          : `Richiesta inviata a ${res.targetName}`
      );
    } catch (err) {
      showFeedback('err', err instanceof Error ? err.message : 'Errore invio richiesta');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespond = async (fromId: string, action: 'accept' | 'decline') => {
    setBusyAction(`req:${fromId}`);
    setFeedback(null);
    try {
      await onRespondRequest(fromId, action);
    } catch (err) {
      showFeedback('err', err instanceof Error ? err.message : 'Operazione non riuscita');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemove = async (friendId: string) => {
    if (confirmRemoveId !== friendId) {
      setConfirmRemoveId(friendId);
      if (confirmRemoveTimerRef.current) window.clearTimeout(confirmRemoveTimerRef.current);
      confirmRemoveTimerRef.current = window.setTimeout(() => {
        setConfirmRemoveId((cur) => (cur === friendId ? null : cur));
      }, 4000);
      return;
    }
    if (confirmRemoveTimerRef.current) window.clearTimeout(confirmRemoveTimerRef.current);
    setBusyAction(`rm:${friendId}`);
    try {
      await onRemoveFriend(friendId);
      setConfirmRemoveId(null);
    } catch (err) {
      showFeedback('err', err instanceof Error ? err.message : 'Impossibile rimuovere amico');
    } finally {
      setBusyAction(null);
    }
  };

  const sortedFriends = useMemo(
    () =>
      [...friends].sort((a, b) => {
        if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
        return a.name.localeCompare(b.name);
      }),
    [friends]
  );

  // Zero-re-render GPU drag handler attached to grab handle & sheet header
  const onDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, a')) return;
    sheetY.stop();
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startY: e.clientY - Math.max(0, sheetY.get()),
      lastY: e.clientY,
      lastTime: now,
      velocity: 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
    }
  };

  const onDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - st.lastTime);
    const instVel = ((e.clientY - st.lastY) / dt) * 1000;
    st.velocity = st.velocity * 0.45 + instVel * 0.55;
    st.lastY = e.clientY;
    st.lastTime = now;

    const rawDy = e.clientY - st.startY;
    // Slight elastic rubber-band resistance if pulled slightly upward, 1:1 smooth pull down
    const clampedDy = rawDy >= 0 ? rawDy : Math.max(-18, rawDy * 0.18);
    sheetY.set(clampedDy);
  };

  const onDragPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    st.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
    }
    const currentY = sheetY.get();
    if (currentY > 96 || (currentY > 28 && st.velocity > 480)) {
      // Close directly from current sheetY — exit animation slides seamlessly down to offscreenY!
      onClose();
    } else {
      animate(sheetY, 0, {
        type: 'spring',
        stiffness: 460,
        damping: 38,
        mass: 0.85,
      });
    }
  };

  const tabIdx = tab === 'notifications' ? 0 : 1;

  const sheetInner = (
    <div className="socialSheetInner">
      <div
        className="socialSheetDragHeader"
        onPointerDown={onDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={onDragPointerEnd}
        onPointerCancel={onDragPointerEnd}
      >
        <div className="socialSheetGrabZone">
          <span className="socialSheetGrabBar" aria-hidden="true" />
        </div>

        <div className="socialSheetTop">
          <div className="socialSheetHeading">
            <AnimatePresence mode="wait" initial={false}>
              <motion.h2
                key={tab}
                className="socialSheetTitle"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              >
                {tab === 'notifications' ? 'Notifiche' : 'Amici'}
              </motion.h2>
            </AnimatePresence>
          </div>

          <div className="socialSheetTopRight">
            {friendCode ? (
              <button
                type="button"
                className={`socialCodeChip tapScaleBtn${copied ? ' isCopied' : ''}`}
                onClick={handleCopyCode}
                title="Copia il tuo codice amico"
              >
                <span>{copied ? 'Copiato' : formatFriendCode(friendCode)}</span>
                {copied ? <Check size={12} strokeWidth={2.6} /> : <Copy size={11.5} />}
              </button>
            ) : loading ? (
              <span className="socialCodeChip isLoading">…</span>
            ) : null}

            <button
              type="button"
              className="socialSheetCloseBtn tapScaleBtn"
              onClick={onClose}
              aria-label="Chiudi"
            >
              <X size={17} strokeWidth={2.3} />
            </button>
          </div>
        </div>
      </div>

      <div
        className="socialSheetSwitch gpuSegmented"
        role="tablist"
        aria-label="Notifiche e Amici"
        style={{ '--seg-idx': tabIdx, '--seg-count': 2 } as React.CSSProperties}
      >
        <span className="socialSwitchSlider" aria-hidden="true" />
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'notifications'}
          className={`socialSwitchTab${tab === 'notifications' ? ' isActive' : ''}`}
          onClick={() => setTab('notifications')}
        >
          <Bell size={14} strokeWidth={2.2} />
          <span>Notifiche</span>
          {notifCount > 0 && <span className="socialSwitchPill">{notifCount}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'friends'}
          className={`socialSwitchTab${tab === 'friends' ? ' isActive' : ''}`}
          onClick={() => setTab('friends')}
        >
          <Users size={14} strokeWidth={2.2} />
          <span>Amici</span>
          {friends.length > 0 && (
            <span className="socialSwitchMeta">
              {onlineCount > 0 ? `${onlineCount} online` : friends.length}
            </span>
          )}
        </button>
      </div>

      {notifBlocked && isAndroidApp() && (
        <button
          type="button"
          className="socialPermRow tapScaleBtn"
          onClick={() => requestAndroidNotificationPermission()}
        >
          <BellOff size={14} />
          <span>Attiva le notifiche per ricevere gli inviti anche ad app chiusa</span>
        </button>
      )}

      <div className="socialSheetScroll">
        <AnimatePresence mode="wait" initial={false}>
          {tab === 'notifications' ? (
            <motion.div
              key="sheet-tab-notif"
              className="socialSheetPane"
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {invites.length > 0 && (
                <div className="socialGroup">
                  <div className="socialGroupBar">
                    <span className="socialGroupTitle">Inviti Watch Party</span>
                    {invites.length > 1 && (
                      <button
                        type="button"
                        className="socialClearLink"
                        onClick={onClearAllInvites}
                      >
                        Cancella
                      </button>
                    )}
                  </div>
                  <div className="socialList">
                    {invites.map((inv) => {
                      const m = inv.media;
                      const title = m?.titleName || `Stanza ${inv.roomCode}`;
                      const ep =
                        m?.type === 'tv' && m.episode
                          ? `S${m.seasonNumber || 1}·E${m.episode.number}`
                          : m?.year || '';
                      return (
                        <div key={inv.id} className="socialNotifRow">
                          {m?.cover ? (
                            <img src={m.cover} alt="" className="socialNotifPoster" />
                          ) : (
                            <span className="socialNotifPosterFallback">
                              {m?.type === 'tv' ? <Tv size={16} /> : <Film size={16} />}
                            </span>
                          )}
                          <div className="socialNotifCopy">
                            <div className="socialNotifMain">{title}</div>
                            <div className="socialNotifSub">
                              <span
                                className="socialNotifWho"
                                style={inv.fromColor ? { color: inv.fromColor } : undefined}
                              >
                                {inv.fromName}
                              </span>
                              {ep ? <span>· {ep}</span> : null}
                              <span>· {formatTimeAgo(inv.createdAt)}</span>
                            </div>
                          </div>
                          <div className="socialNotifRight">
                            <button
                              type="button"
                              className="socialEnterPill tapScaleBtn"
                              onClick={() => onAcceptInvite(inv)}
                            >
                              <Play size={11.5} fill="currentColor" />
                              <span>Entra</span>
                            </button>
                            <button
                              type="button"
                              className="socialMiniIconBtn tapScaleBtn"
                              onClick={() => onDismissInvite(inv.id)}
                              aria-label="Ignora invito"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {incomingRequests.length > 0 && (
                <div className="socialGroup">
                  <div className="socialGroupBar">
                    <span className="socialGroupTitle">Richieste di amicizia</span>
                  </div>
                  <div className="socialList">
                    {incomingRequests.map((req) => {
                      const isBusy = busyAction === `req:${req.userId}`;
                      return (
                        <div key={req.userId} className="socialNotifRow">
                          <FriendAvatar
                            name={req.name}
                            avatar={req.avatar}
                            color={req.color}
                          />
                          <div className="socialNotifCopy">
                            <div
                              className="socialNotifMain"
                              style={req.color ? { color: req.color } : undefined}
                            >
                              {req.name}
                            </div>
                            <div className="socialNotifSub">
                              Vuole aggiungerti · {formatFriendCode(req.friendCode)}
                            </div>
                          </div>
                          <div className="socialNotifRight">
                            <button
                              type="button"
                              className="socialAcceptPill tapScaleBtn"
                              disabled={isBusy}
                              onClick={() => handleRespond(req.userId, 'accept')}
                            >
                              {isBusy ? (
                                <Loader2 size={13} className="spinSlow" />
                              ) : (
                                <>
                                  <Check size={13} strokeWidth={2.5} />
                                  <span>Accetta</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="socialMiniIconBtn tapScaleBtn"
                              disabled={isBusy}
                              onClick={() => handleRespond(req.userId, 'decline')}
                              aria-label="Rifiuta"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {invites.length === 0 && incomingRequests.length === 0 && (
                <div className="socialZeroState">
                  <Bell size={22} strokeWidth={1.7} className="socialZeroIcon" />
                  <p className="socialZeroTitle">Tutto tranquillo</p>
                  <p className="socialZeroSub">
                    Gli inviti ai Watch Party e le richieste di amicizia appariranno qui.
                  </p>
                  {friends.length === 0 && (
                    <button
                      type="button"
                      className="socialZeroBtn tapScaleBtn"
                      onClick={() => setTab('friends')}
                    >
                      <UserPlus size={14} />
                      <span>Aggiungi amici</span>
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="sheet-tab-friends"
              className="socialSheetPane"
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -3 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <form className="socialAddBar" onSubmit={handleAddFriend}>
                <UserPlus size={15} className="socialAddBarIcon" aria-hidden="true" />
                <input
                  type="text"
                  className="socialAddBarInput"
                  placeholder="Aggiungi con codice amico (es. 4K9-P2M)"
                  value={codeInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const clean = sanitizeFriendCodeInput(raw);
                    const formatted =
                      clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
                    setCodeInput(formatted);
                    if (feedback) setFeedback(null);
                  }}
                  maxLength={7}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  className="socialAddBarSubmit tapScaleBtn"
                  disabled={busyAction === 'add' || sanitizeFriendCodeInput(codeInput).length < 6}
                  aria-label="Invia richiesta di amicizia"
                >
                  {busyAction === 'add' ? (
                    <Loader2 size={14} className="spinSlow" />
                  ) : (
                    <Plus size={16} strokeWidth={2.5} />
                  )}
                </button>
              </form>

              <AnimatePresence initial={false}>
                {feedback && (
                  <motion.div
                    key={feedback.id}
                    className="socialToastWrap"
                    initial={{ opacity: 0, height: 0, y: -4 }}
                    animate={{ opacity: 1, height: 'auto', y: 0 }}
                    exit={{ opacity: 0, height: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <p className={`socialToastLine ${feedback.kind}`}>{feedback.text}</p>
                  </motion.div>
                )}
              </AnimatePresence>

              {sortedFriends.length > 0 ? (
                <div className="socialList">
                  {sortedFriends.map((f) => {
                    const isRemoving = busyAction === `rm:${f.userId}`;
                    const confirming = confirmRemoveId === f.userId;
                    return (
                      <div key={f.userId} className="socialNotifRow">
                        <FriendAvatar
                          name={f.name}
                          avatar={f.avatar}
                          color={f.color}
                          online={Boolean(f.online)}
                        />
                        <div className="socialNotifCopy">
                          <div
                            className="socialNotifMain"
                            style={f.color ? { color: f.color } : undefined}
                          >
                            {f.name}
                          </div>
                          <div
                            className={`socialNotifSub isFriendStatus${f.online ? ' isOnline' : ''}`}
                          >
                            {f.online ? 'Online' : 'Offline'}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`socialRemoveChip tapScaleBtn${confirming ? ' isConfirm' : ''}`}
                          disabled={isRemoving}
                          onClick={() => handleRemove(f.userId)}
                          title={confirming ? 'Conferma rimozione' : 'Rimuovi amico'}
                        >
                          {isRemoving ? (
                            <Loader2 size={13} className="spinSlow" />
                          ) : confirming ? (
                            <span>Rimuovi?</span>
                          ) : (
                            <Trash2 size={14} />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="socialZeroState">
                  <Users size={22} strokeWidth={1.7} className="socialZeroIcon" />
                  <p className="socialZeroTitle">Nessun amico ancora</p>
                  <p className="socialZeroSub">
                    Tocca il tuo codice in alto per copiarlo o inserisci quello di un amico qui sopra.
                  </p>
                </div>
              )}

              {outgoingRequests.length > 0 && (
                <div className="socialGroup">
                  <div className="socialGroupBar">
                    <span className="socialGroupTitle">In attesa di risposta</span>
                  </div>
                  <div className="socialList">
                    {outgoingRequests.map((req) => (
                      <div key={req.userId} className="socialNotifRow isMuted">
                        <FriendAvatar
                          name={req.name}
                          avatar={req.avatar}
                          color={req.color}
                          size="sm"
                        />
                        <div className="socialNotifCopy">
                          <div className="socialNotifMain">{req.name}</div>
                          <div className="socialNotifSub">
                            Richiesta inviata · {formatFriendCode(req.friendCode)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="socialMiniIconBtn tapScaleBtn"
                          onClick={() => handleRespond(req.userId, 'decline')}
                          aria-label="Annulla richiesta"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );

  return (
    <AnimatePresence>
      {open && (
        <div
          key="friends-bottom-sheet"
          className="socialSheetOverlay"
          role="dialog"
          aria-modal="true"
          aria-label="Notifiche e amici"
        >
          <motion.div
            className={lg.enabled ? 'lumaDialogScrim' : 'lumaClassicScrim'}
            style={{ opacity: scrimOpacity }}
            onClick={onClose}
            aria-hidden="true"
          />

          <motion.section
            className={`socialSheetPanel${lg.enabled ? ' isLiquidGlass' : ''}`}
            style={{ y: sheetY }}
            initial={{ y: offscreenY }}
            animate={{
              y: 0,
              transition: { duration: 0.36, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              y: offscreenY,
              transition: { duration: 0.26, ease: [0.32, 0.72, 0, 1] },
            }}
          >
            {lg.enabled ? (
              <LiquidGlassSurface
                preset="dialog"
                variant="regular"
                theme="dark"
                shape="rounded-rect"
                cornerRadius={[30, 30, 0, 0]}
                blur={10}
                refractionHeight={18}
                refractionAmount={26}
                depthEffect={0.5}
                surfaceColor="rgba(14, 16, 22, 0.72)"
                highlight={{ style: 'plain', width: 0.65, blurRadius: 0.25, alpha: 0.32 }}
                chromaticAberration={lg.chromatic ? 0.3 : 0}
                className="lumaSocialSheetSurface"
              >
                {sheetInner}
              </LiquidGlassSurface>
            ) : (
              sheetInner
            )}
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  );
}
