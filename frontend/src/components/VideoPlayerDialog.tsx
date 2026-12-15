import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, AnimatePresence, motion } from 'framer-motion';
import Hls from 'hls.js';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Crown,
  Gauge,
  Headphones,
  LogOut,
  Maximize,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  Pause,
  Reply,
  Settings,
  Share2,
  Signal,
  SkipForward,
  SmilePlus,
  Subtitles,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { fetchPreviewStream, fetchStreamUrl } from '../api';
import {
  buildWatchPartyWsUrl,
  toPartyMedia,
} from '../utils/watchParty';
import { getCachedAvatarSrc } from '../utils/avatarCache';
import { registerBackHandler } from '../utils/backGuard';
import { PlaySolidIcon } from './Icons';
import { WatchPartyModal } from './WatchPartyModal';
import { LiquidButton } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import { useDownloads } from './DownloadsContext';
import {
  CHRISTMAS_ENABLED,
  WatchPartyChristmasSnow,
} from '../christmas/WatchPartyChristmasOverlay';
import type { FullscreenOrientationId } from '../settings';
import type { SocialFriend } from '../utils/social';
import type {
  PlaybackRequest,
  WatchPartyChatMessage,
  WatchPartyMedia,
  WatchPartyMember,
  WatchPartyReplyRef,
  WatchPartySession,
  WatchProgressItem,
} from '../types';

interface VideoPlayerDialogProps {
  request: PlaybackRequest | null;
  partySession?: WatchPartySession | null;
  skipSeconds?: number;
  autoNextEpisode?: boolean;
  saveWatchHistory?: boolean;
  fullscreenOrientation?: FullscreenOrientationId;
  partyFloatingBubbles?: boolean;
  partyAutoOpenChat?: boolean;
  partySwipeHaptics?: boolean;
  partyShowAvatars?: boolean;
  partyDefaultAllowAll?: boolean;
  profileName?: string;
  profileNameColor?: string;
  profileAvatar?: string;
  onClose: () => void;
  onLeaveParty?: () => void;
  onStartParty?: (playback: PlaybackRequest, session: WatchPartySession) => void;
  friends?: SocialFriend[];
  onInviteFriends?: (
    friendIds: string[],
    roomCode: string,
    media: WatchPartyMedia
  ) => Promise<void> | void;
  onOpenProfileSettings?: () => void;
  onSaveProgress: (item: WatchProgressItem) => void;
  onChangeRequest: (next: PlaybackRequest) => void;
}

type SettingsTab = 'quality' | 'speed' | 'audio' | 'subs' | 'fit';
type SettingsPanel = 'none' | SettingsTab;
type VideoFitMode = 'contain' | 'cover' | 'fill';

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const FIT_OPTIONS: Array<{ mode: VideoFitMode; label: string; hint: string }> = [
  { mode: 'contain', label: 'Adatta', hint: 'Originale' },
  { mode: 'cover', label: 'Riempi', hint: 'Senza bande' },
  { mode: 'fill', label: 'Estendi', hint: 'Schermo intero' },
];
const REACTION_EMOJIS = ['❤️', '👌', '🤔', '😢', '😮'];

const LANG_LABEL_MAP: Record<string, string> = {
  italian: 'Italiano',
  ita: 'Italiano',
  it: 'Italiano',
  english: 'Inglese',
  eng: 'Inglese',
  en: 'Inglese',
  french: 'Francese',
  fre: 'Francese',
  fra: 'Francese',
  fr: 'Francese',
  spanish: 'Spagnolo',
  spa: 'Spagnolo',
  es: 'Spagnolo',
  german: 'Tedesco',
  ger: 'Tedesco',
  deu: 'Tedesco',
  de: 'Tedesco',
  portuguese: 'Portoghese',
  por: 'Portoghese',
  pt: 'Portoghese',
  japanese: 'Giapponese',
  jpn: 'Giapponese',
  ja: 'Giapponese',
  korean: 'Coreano',
  kor: 'Coreano',
  ko: 'Coreano',
  arabic: 'Arabo',
  ara: 'Arabo',
  dutch: 'Olandese',
  dut: 'Olandese',
  nld: 'Olandese',
  polish: 'Polacco',
  pol: 'Polacco',
  russian: 'Russo',
  rus: 'Russo',
  turkish: 'Turco',
  tur: 'Turco',
  greek: 'Greco',
  gre: 'Greco',
  czech: 'Ceco',
  cze: 'Ceco',
  danish: 'Danese',
  dan: 'Danese',
  finnish: 'Finlandese',
  fin: 'Finlandese',
  swedish: 'Svedese',
  swe: 'Svedese',
  norwegian: 'Norvegese',
  nor: 'Norvegese',
  romanian: 'Rumeno',
  rum: 'Rumeno',
  hungarian: 'Ungherese',
  hun: 'Ungherese',
  ukrainian: 'Ucraino',
  ukr: 'Ucraino',
  chinese: 'Cinese',
  chi: 'Cinese',
  zho: 'Cinese',
  filipino: 'Filippino',
  fil: 'Filippino',
};

function formatMediaTrackLabel(name?: string, lang?: string, fallback?: string): string {
  const raw = (name || '').trim();
  const baseLang = (lang || '').trim().toLowerCase();
  if (!raw) {
    return LANG_LABEL_MAP[baseLang] || lang || fallback || 'Predefinito';
  }
  const suffixMatch = raw.match(/(\s*(?:\[[^\]]+\]|\([^)]+\)))+$/);
  const suffix = suffixMatch ? suffixMatch[0] : '';
  const core = (suffix ? raw.slice(0, raw.length - suffix.length) : raw).trim();
  const localized = LANG_LABEL_MAP[core.toLowerCase()];
  if (localized) {
    const cleanSuffix = suffix
      .replace(/\(Latin American\)/i, '(America Latina)')
      .replace(/\(European\)/i, '(Europa)')
      .replace(/\(Forced\)/i, '(Forzati)')
      .replace(/\[Forced\]/i, '[Forzati]');
    return `${localized}${cleanSuffix}`;
  }
  return raw;
}

function trackPriority(label: string, lang?: string): number {
  const l = `${label} ${lang || ''}`.toLowerCase();
  if (l.includes('italian') || /\bita\b|\bit\b/.test(l)) return 0;
  if (l.includes('inglese') || l.includes('english') || /\beng\b|\ben\b/.test(l)) return 1;
  return 2;
}

interface RemoteSyncState {
  playing: boolean;
  position: number;
  playbackRate: number;
  updatedAt: number;
  serverTime: number;
}

interface FloatingBubble {
  id: string;
  name: string;
  color: string;
  avatar?: string;
  text: string;
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '00:00';
  const s = Math.floor(secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatClock(ts: number): string {
  try {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

function splitMessageTail(text: string): { lead: string; tail: string; bindTail: boolean } {
  const lastNewline = text.lastIndexOf('\n');
  const lastSpace = text.lastIndexOf(' ');
  const lastBreak = Math.max(lastNewline, lastSpace);
  if (lastBreak < 0) {
    // Keep short single-word messages bound to the timestamp so the clock never orphans onto a new line
    return { lead: '', tail: text, bindTail: text.length > 0 && text.length <= 16 };
  }
  const lead = text.slice(0, lastBreak + 1);
  const tail = text.slice(lastBreak + 1);
  const hasPrevTextOnLine =
    lastSpace > lastNewline && lead.slice(lastNewline + 1).trim().length > 0;
  // Bind the last short word to the timestamp so the timestamp never sits alone on an empty bottom row
  const bindTail = hasPrevTextOnLine && tail.length > 0 && tail.length <= 16;
  return { lead, tail, bindTail };
}

function SkipBackRoundedIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5.2 5.6v12.8" />
      <path d="M17.1 5.3 10 10.55c-1.15.85-1.15 2.05 0 2.9l7.1 5.25c1.12.83 2.1.33 2.1-1.08V6.38c0-1.41-.98-1.91-2.1-1.08Z" />
    </svg>
  );
}

function SkipForwardRoundedIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.9 5.3 14 10.55c1.15.85 1.15 2.05 0 2.9l-7.1 5.25c-1.12.83-2.1.33-2.1-1.08V6.38c0-1.41.98-1.91 2.1-1.08Z" />
      <path d="M18.8 5.6v12.8" />
    </svg>
  );
}

function SendSolidIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M5.4 4.85c-.62-.28-1.3.18-1.3.86v3.72c0 .44.31.82.74.91l6.85 1.46c.22.05.22.35 0 .4l-6.85 1.46a.93.93 0 0 0-.74.91v3.72c0 .68.68 1.14 1.3.86l14.95-6.64c.67-.3.67-1.26 0-1.56L5.4 4.85Z" />
    </svg>
  );
}

export function VideoPlayerDialog({
  request,
  partySession = null,
  skipSeconds = 10,
  autoNextEpisode = false,
  saveWatchHistory = true,
  fullscreenOrientation = 'left',
  partyFloatingBubbles = true,
  partyAutoOpenChat = true,
  partySwipeHaptics = true,
  partyShowAvatars = true,
  partyDefaultAllowAll = false,
  profileName = '',
  profileNameColor = '',
  profileAvatar = '',
  onClose,
  onLeaveParty,
  onStartParty,
  friends = [],
  onInviteFriends,
  onOpenProfileSettings,
  onSaveProgress,
  onChangeRequest,
}: VideoPlayerDialogProps) {
  const lg = useMobileLiquidGlass();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoPaneRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pipFlipStartRef = useRef<DOMRect | null>(null);
  const pipFlipCtrlRef = useRef<{ stop: () => void } | null>(null);
  const pipExitGuardUntilRef = useRef<number>(0);
  const pipPointerDownActiveRef = useRef<boolean>(false);
  const baselineLandscapeHRef = useRef<number>(0);
  const kbSeenOpenRef = useRef<boolean>(false);
  const suppressMsgClickUntilRef = useRef<number>(0);
  const swipeGestureRef = useRef<{
    el: HTMLDivElement;
    startX: number;
    startY: number;
    isOwn: boolean;
    locked: null | 'swipe' | 'scroll';
    armed: boolean;
    msg: WatchPartyReplyRef;
  } | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const skipToastTimerRef = useRef<number | null>(null);
  const rippleTimerRef = useRef<number | null>(null);
  const partyNoticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const typingEmitTimerRef = useRef<number | null>(null);
  const typingPeersTimersRef = useRef<Map<string, number>>(new Map());
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const chatBarRef = useRef<HTMLFormElement>(null);
  const chatSendBtnRef = useRef<HTMLButtonElement>(null);
  const isChatNearBottomRef = useRef(true);
  const chatWasOpenRef = useRef(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({
    time: 0,
    side: 'center',
  });
  const videoTapStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const lastTouchTapHandledAtRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const skipAccumRef = useRef<{
    dir: 'back' | 'forward';
    total: number;
    expiresAt: number;
  }>({ dir: 'forward', total: 0, expiresAt: 0 });
  const settingsAnimRef = useRef<HTMLDivElement>(null);
  const settingsBodyRef = useRef<HTMLDivElement>(null);
  const settingsFromHRef = useRef<number | null>(null);
  const settingsAnimCtrlRef = useRef<{ stop: () => void } | null>(null);
  const sentSeenIdsRef = useRef<Set<string>>(new Set());

  const wsRef = useRef<WebSocket | null>(null);
  const wsPingRef = useRef<number | null>(null);
  const wsReconnectRef = useRef<number | null>(null);
  const applyingRemoteUntilRef = useRef(0);
  const suppressPlayPauseSyncUntilRef = useRef(0);
  const isUnloadingStreamRef = useRef(false);
  const clockOffsetRef = useRef(0);
  const pendingSyncRef = useRef<RemoteSyncState | null>(null);
  const lastRemoteSyncRef = useRef<RemoteSyncState | null>(null);
  const intendedPlayingRef = useRef<boolean | null>(null);
  const scrubbingRef = useRef(false);
  const scrubValueRef = useRef<number | null>(null);
  const partySessionRef = useRef<WatchPartySession | null>(partySession);
  partySessionRef.current = partySession;
  const requestRef = useRef<PlaybackRequest | null>(request);
  const openMenuRef = useRef<SettingsPanel>('none');
  const chatOpenRef = useRef(false);
  const partyFloatingBubblesRef = useRef(partyFloatingBubbles);
  partyFloatingBubblesRef.current = partyFloatingBubbles;
  const partyAutoOpenChatRef = useRef(partyAutoOpenChat);
  partyAutoOpenChatRef.current = partyAutoOpenChat;
  requestRef.current = request;

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [hudVisible, setHudVisible] = useState(true);
  const [isFs, setIsFs] = useState(false);
  const [openMenu, setOpenMenu] = useState<SettingsPanel>('none');
  openMenuRef.current = openMenu;

  const [playRipple, setPlayRipple] = useState<{ id: number; playing: boolean } | null>(null);
  const [skipFeedback, setSkipFeedback] = useState<{
    dir: 'back' | 'forward';
    total: number;
    pulse: number;
  } | null>(null);

  const [qualityLevels, setQualityLevels] = useState<{ idx: number; label: string; height: number }[]>([]);
  const [activeQuality, setActiveQuality] = useState(-1); // -1 = Auto
  const [currentAutoHeight, setCurrentAutoHeight] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [fitMode, setFitMode] = useState<VideoFitMode>('contain');

  const [audioTracks, setAudioTracks] = useState<{ idx: number; label: string; lang?: string }[]>([]);
  const [activeAudio, setActiveAudio] = useState(-1);
  const [subTracks, setSubTracks] = useState<{ idx: number; label: string; lang?: string }[]>([]);
  const [activeSub, setActiveSub] = useState(-1);
  const [activeCueLines, setActiveCueLines] = useState<string[]>([]);

  const [chatOpen, setChatOpen] = useState(false);
  chatOpenRef.current = chatOpen;
  const [chatExpanded, setChatExpanded] = useState(false);
  const [sheetHeightPx, setSheetHeightPx] = useState<number | null>(null);
  const [isSheetDragging, setIsSheetDragging] = useState(false);
  const sheetAsideRef = useRef<HTMLElement | null>(null);
  const sheetDragRef = useRef<{
    pointerId: number;
    startY: number;
    startH: number;
    minH: number;
    maxH: number;
    lastH: number;
    moved: boolean;
  } | null>(null);
  const suppressHandleClickRef = useRef(false);
  const [roomDrawerOpen, setRoomDrawerOpen] = useState(false);
  const [chatInputFocused, setChatInputFocused] = useState(false);
  const [isMobileLandscape, setIsMobileLandscape] = useState(false);
  const [pipMetrics, setPipMetrics] = useState<{
    stageH: number;
    pipW: number;
    pipH: number;
    topOffset: number;
  }>({ stageH: 150, pipW: 224, pipH: 126, topOffset: 0 });
  const [partyConnected, setPartyConnected] = useState(false);
  const [partyHostId, setPartyHostId] = useState(partySession?.hostId || '');
  const [partyAllowAll, setPartyAllowAll] = useState(Boolean(partySession?.allowAllControls));
  const [partyMembers, setPartyMembers] = useState<WatchPartyMember[]>([]);
  const [partyRoomAvatars, setPartyRoomAvatars] = useState<Record<string, string>>({});
  const [partyChat, setPartyChat] = useState<WatchPartyChatMessage[]>([]);
  const [floatingBubbles, setFloatingBubbles] = useState<FloatingBubble[]>([]);
  const [typingPeers, setTypingPeers] = useState<Array<{ peerId: string; name: string; color: string }>>([]);
  const typingPeersRef = useRef<Array<{ peerId: string; name: string; color: string }>>([]);
  typingPeersRef.current = typingPeers;
  const typingBubbleRef = useRef<HTMLDivElement | null>(null);
  const pendingTypingMorphRef = useRef<{ msgId: string; peerId: string; width: number; height: number } | null>(null);
  const skipTypingExitPeerRef = useRef<string | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<WatchPartyReplyRef | null>(null);
  const [tappedMsgId, setTappedMsgId] = useState<string | null>(null);
  const [pickerMsgId, setPickerMsgId] = useState<string | null>(null);
  const [unreadChat, setUnreadChat] = useState(0);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [partyNotice, setPartyNotice] = useState<{ id: number; text: string } | null>(null);
  const [playerPartyModalOpen, setPlayerPartyModalOpen] = useState(false);
  const [invitedFriendMap, setInvitedFriendMap] = useState<Record<string, boolean>>({});
  const [isOfflinePlayback, setIsOfflinePlayback] = useState(false);
  const downloads = useDownloads();
  const getOfflineHlsUrlRef = useRef(downloads.getOfflineHlsUrl);
  getOfflineHlsUrlRef.current = downloads.getOfflineHlsUrl;

  useEffect(() => {
    if (!request || partySession) {
      setPlayerPartyModalOpen(false);
    }
  }, [request, partySession]);

  const isPartyActive = Boolean(partySession);
  const isPartyHost = Boolean(partySession && partyHostId === partySession.peerId);
  const canControlParty = !isPartyActive || isPartyHost || partyAllowAll;

  const triggerPlayRipple = (isNowPlaying: boolean) => {
    setPlayRipple({ id: Date.now(), playing: isNowPlaying });
    if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = window.setTimeout(() => setPlayRipple(null), 420);
  };

  const showPartyNotice = (text: string, ms = 2400) => {
    setPartyNotice({ id: Date.now(), text });
    if (partyNoticeTimerRef.current) window.clearTimeout(partyNoticeTimerRef.current);
    partyNoticeTimerRef.current = window.setTimeout(() => setPartyNotice(null), ms);
  };

  const pushFloatingBubble = (name: string, color: string, text: string, avatar?: string) => {
    const id = `bub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFloatingBubbles((prev) => [...prev.slice(-2), { id, name, color, avatar, text }]);
    window.setTimeout(() => {
      setFloatingBubbles((prev) => prev.filter((b) => b.id !== id));
    }, 4200);
  };

  const applyRemotePlayback = (sync: RemoteSyncState) => {
    lastRemoteSyncRef.current = sync;
    intendedPlayingRef.current = sync.playing;
    applyingRemoteUntilRef.current = Date.now() + 1200;

    const v = videoRef.current;
    // Always enforce pause immediately — even before readyState >= 1 — to cancel any in-flight play()
    if (!sync.playing && v) {
      if (!v.paused) v.pause();
      setPlaying(false);
    }

    if (!v || v.readyState < 1) {
      pendingSyncRef.current = sync;
      return;
    }
    pendingSyncRef.current = null;

    const nowServer = Date.now() + clockOffsetRef.current;
    const elapsedSec = sync.playing ? Math.max(0, (nowServer - sync.updatedAt) / 1000) : 0;
    const rawTarget = sync.position + elapsedSec * (sync.playbackRate || 1);
    const maxD = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : rawTarget;
    const targetPos = Math.max(0, Math.min(maxD, rawTarget));

    if (Math.abs(v.playbackRate - sync.playbackRate) > 0.01) {
      v.playbackRate = sync.playbackRate;
      setPlaybackRate(sync.playbackRate);
    }

    // Pause BEFORE seeking when remote state is paused so seeking can never resume playback
    if (!sync.playing && !v.paused) {
      v.pause();
      setPlaying(false);
    }

    const driftThreshold = sync.playing ? 0.85 : 0.15;
    if (Math.abs(v.currentTime - targetPos) > driftThreshold) {
      v.currentTime = targetPos;
      setCurrentTime(targetPos);
    }

    if (sync.playing) {
      if (v.paused) {
        v.play().catch(() => {
          v.muted = true;
          setMuted(true);
          showPartyNotice('Audio disattivato dal browser · tocca per riattivare', 2800);
          v.play().catch(() => {});
        });
      }
    } else {
      if (!v.paused) v.pause();
      setPlaying(false);
      setLoading(false);
      bumpHud(true);
    }
  };

  const sendPartySync = (
    action: 'play' | 'pause' | 'seek' | 'rate' | 'episode',
    override?: { playing?: boolean; position?: number; playbackRate?: number; media?: WatchPartyMedia }
  ) => {
    if (!partySessionRef.current) return;
    if (Date.now() < applyingRemoteUntilRef.current) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const v = videoRef.current;
    const resolvedPlaying =
      override?.playing !== undefined
        ? Boolean(override.playing)
        : Boolean(v && !v.paused && !v.ended);
    intendedPlayingRef.current = resolvedPlaying;
    ws.send(
      JSON.stringify({
        type: 'sync',
        action,
        playing: resolvedPlaying,
        position: override?.position ?? (v?.currentTime || 0),
        playbackRate: override?.playbackRate ?? playbackRate,
        media: override?.media,
      })
    );
  };

  const emitTyping = (isTyping: boolean) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'typing', isTyping }));
  };

  const nextEpisode = (() => {
    if (!request || request.isTrailer || request.type !== 'tv' || !request.episode || !request.episodes) return null;
    const pos = request.episodes.findIndex((e) => e.id === request.episode?.id);
    if (pos >= 0 && pos + 1 < request.episodes.length) return request.episodes[pos + 1];
    return null;
  })();

  const bumpHud = (keepOpen = false) => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!keepOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        if (videoRef.current && !videoRef.current.paused && openMenuRef.current === 'none') {
          setHudVisible(false);
        }
      }, 3200);
    }
  };

  const persistCurrentProgress = () => {
    if (!saveWatchHistory || request?.isTrailer) return;
    const v = videoRef.current;
    if (!request || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    if (v.currentTime < 3) return;
    onSaveProgress({
      id: request.titleId,
      slug: request.slug,
      name: request.titleName,
      type: request.type,
      cover: request.cover,
      year: request.year,
      currentTime: v.currentTime,
      duration: v.duration,
      seasonNumber: request.seasonNumber,
      episodeId: request.episode?.id,
      episodeNumber: request.episode?.number,
      episodeName: request.episode?.name,
      updatedAt: Date.now(),
    });
  };

  const persistCurrentProgressRef = useRef<() => void>(() => {});
  persistCurrentProgressRef.current = persistCurrentProgress;

  useEffect(() => {
    if (!partySession) {
      setPartyConnected(false);
      setChatOpen(false);
      setChatExpanded(false);
      setRoomDrawerOpen(false);
      setPartyMembers([]);
      setPartyRoomAvatars({});
      setPartyChat([]);
      setFloatingBubbles([]);
      setTypingPeers([]);
      setReplyingTo(null);
      setUnreadChat(0);
      sentSeenIdsRef.current.clear();
      pendingSyncRef.current = null;
      lastRemoteSyncRef.current = null;
      intendedPlayingRef.current = null;
      return;
    }

    sentSeenIdsRef.current.clear();
    pendingSyncRef.current = null;
    lastRemoteSyncRef.current = null;
    intendedPlayingRef.current =
      partySession.isCreator === false && partySession.initialPlaying === false ? false : null;
    setPartyHostId(partySession.hostId);
    setPartyAllowAll(partySession.allowAllControls);
    setUnreadChat(0);
    setChatOpen(partyAutoOpenChatRef.current);

    let disposed = false;
    let hasConnectedOnce = false;
    let reconnectAttempt = 0;

    const scheduleReconnect = () => {
      if (disposed) return;
      if (wsReconnectRef.current) {
        window.clearTimeout(wsReconnectRef.current);
        wsReconnectRef.current = null;
      }
      const delays = [800, 1400, 2200, 3200, 4000];
      const delay = delays[Math.min(reconnectAttempt, delays.length - 1)];
      reconnectAttempt += 1;
      wsReconnectRef.current = window.setTimeout(() => {
        wsReconnectRef.current = null;
        connect(hasConnectedOnce);
      }, delay);
    };

    const connect = (isReconnect = false) => {
      if (disposed) return;
      if (wsReconnectRef.current) {
        window.clearTimeout(wsReconnectRef.current);
        wsReconnectRef.current = null;
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        return;
      }
      const wsUrl = buildWatchPartyWsUrl(
        partySession.code,
        partySession.peerId,
        partySession.peerName,
        isReconnect,
        partySession.peerAvatar || '',
        partySession.peerColor || ''
      );
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      let lastActivityAt = Date.now();

      ws.onopen = () => {
        if (disposed || wsRef.current !== ws) {
          try {
            ws.close(1000, 'reconnected');
          } catch {
          }
          return;
        }
        hasConnectedOnce = true;
        reconnectAttempt = 0;
        lastActivityAt = Date.now();
        setPartyConnected(true);
        if (partySession.peerAvatar && partySession.peerAvatar.startsWith('data:image/')) {
          try {
            ws.send(
              JSON.stringify({
                type: 'set_avatar',
                avatar: partySession.peerAvatar,
              })
            );
          } catch {
          }
        }
        if (wsPingRef.current) window.clearInterval(wsPingRef.current);
        wsPingRef.current = window.setInterval(() => {
          if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;
          // Detect half-open silent mobile sockets quickly (within the 12s server grace period)
          if (Date.now() - lastActivityAt > 32_000) {
            try {
              ws.close();
            } catch {
            }
            return;
          }
          try {
            ws.send('ping');
          } catch {
          }
        }, 15_000);
      };

      ws.onmessage = (evt) => {
        lastActivityAt = Date.now();
        if (disposed || typeof evt.data !== 'string' || evt.data === 'pong') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return;
        }

        if (typeof msg.serverTime === 'number') {
          clockOffsetRef.current = msg.serverTime - Date.now();
        }

        if (msg.type === 'room_state') {
          if (typeof msg.hostId === 'string') setPartyHostId(msg.hostId);
          setPartyAllowAll(Boolean(msg.allowAllControls));
          const nextMembers = Array.isArray(msg.members) ? (msg.members as WatchPartyMember[]) : [];
          if (Array.isArray(msg.members)) setPartyMembers(nextMembers);
          if (msg.roomAvatars && typeof msg.roomAvatars === 'object') {
            setPartyRoomAvatars(msg.roomAvatars as Record<string, string>);
          }
          if (Array.isArray(msg.chat)) setPartyChat(msg.chat as WatchPartyChatMessage[]);

          const remoteSnapshot: RemoteSyncState = {
            playing: Boolean(msg.playing),
            position: Number(msg.position) || 0,
            playbackRate: Number(msg.playbackRate) || 1,
            updatedAt: Number(msg.updatedAt) || Date.now(),
            serverTime: Number(msg.serverTime) || Date.now(),
          };
          const isHostSelf = msg.hostId === partySession.peerId;
          const isSoloFreshHost = isHostSelf && !isReconnect && nextMembers.length <= 1;

          if (!isSoloFreshHost) {
            applyRemotePlayback(remoteSnapshot);
          } else {
            lastRemoteSyncRef.current = remoteSnapshot;
            const v = videoRef.current;
            if (v && !v.paused && !remoteSnapshot.playing) {
              // Fresh host is already playing locally — push real playing state to server immediately
              sendPartySync('play', { playing: true, position: v.currentTime || 0 });
            } else if (v && v.paused) {
              intendedPlayingRef.current = false;
            }
          }
          return;
        }

        if (msg.type === 'members') {
          if (typeof msg.hostId === 'string') setPartyHostId(msg.hostId);
          if (Array.isArray(msg.members)) {
            const nextM = msg.members as WatchPartyMember[];
            setPartyMembers(nextM);
            setPartyRoomAvatars((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const m of nextM) {
                if (m.avatar && next[m.peerId] !== m.avatar) {
                  next[m.peerId] = m.avatar;
                  changed = true;
                }
              }
              return changed ? next : prev;
            });
          }
          return;
        }

        if (msg.type === 'permissions') {
          setPartyAllowAll(Boolean(msg.allowAllControls));
          if (typeof msg.hostId === 'string') setPartyHostId(msg.hostId);
          return;
        }

        if (msg.type === 'permission_denied') {
          showPartyNotice(String(msg.message || "Solo l'host può controllare la riproduzione"));
          return;
        }

        if (msg.type === 'typing') {
          const pid = String(msg.peerId || '');
          if (!pid || pid === partySession.peerId) return;
          const isT = Boolean(msg.isTyping);
          const timers = typingPeersTimersRef.current;
          const old = timers.get(pid);
          if (old) window.clearTimeout(old);

          if (isT) {
            setTypingPeers((prev) => {
              if (prev.some((x) => x.peerId === pid)) return prev;
              return [
                ...prev,
                {
                  peerId: pid,
                  name: String(msg.name || 'Ospite'),
                  color: String(msg.color || '#60a5fa'),
                },
              ];
            });
            timers.set(
              pid,
              window.setTimeout(() => {
                timers.delete(pid);
                setTypingPeers((prev) => prev.filter((x) => x.peerId !== pid));
              }, 3500)
            );
          } else {
            timers.delete(pid);
            setTypingPeers((prev) => prev.filter((x) => x.peerId !== pid));
          }
          return;
        }

        if (msg.type === 'reaction') {
          const msgId = String(msg.msgId || '');
          const reactions = (msg.reactions as Record<string, string[]>) || {};
          if (!msgId) return;
          setPartyChat((prev) =>
            prev.map((m) => (m.id === msgId ? { ...m, reactions } : m))
          );
          return;
        }

        if (msg.type === 'seen_update' && Array.isArray(msg.updates)) {
          const byId = new Map<string, string[]>();
          for (const u of msg.updates as Array<{ msgId?: string; seenBy?: string[] }>) {
            if (u?.msgId && Array.isArray(u.seenBy)) {
              byId.set(String(u.msgId), u.seenBy);
            }
          }
          if (byId.size > 0) {
            setPartyChat((prev) =>
              prev.map((m) => (byId.has(m.id) ? { ...m, seenBy: byId.get(m.id) } : m))
            );
          }
          return;
        }

        if (msg.type === 'sync') {
          const action = String(msg.action || 'seek');
          const byName = String(msg.byName || 'Host');
          const remoteMedia = msg.media as WatchPartyMedia | undefined;

          const currReq = requestRef.current;
          if (
            action === 'episode' &&
            remoteMedia &&
            currReq &&
            remoteMedia.episode &&
            currReq.episode?.id !== remoteMedia.episode.id
          ) {
            applyingRemoteUntilRef.current = Date.now() + 1200;
            pendingSyncRef.current = {
              playing: Boolean(msg.playing),
              position: Number(msg.position) || 0,
              playbackRate: Number(msg.playbackRate) || 1,
              updatedAt: Number(msg.updatedAt) || Date.now(),
              serverTime: Number(msg.serverTime) || Date.now(),
            };
            onChangeRequest({
              ...currReq,
              seasonNumber: remoteMedia.seasonNumber ?? currReq.seasonNumber,
              episode: remoteMedia.episode,
              resumeAt: 0,
            });
            showPartyNotice(`${byName} ha avviato Ep. ${remoteMedia.episode.number}`);
            return;
          }

          applyRemotePlayback({
            playing: Boolean(msg.playing),
            position: Number(msg.position) || 0,
            playbackRate: Number(msg.playbackRate) || 1,
            updatedAt: Number(msg.updatedAt) || Date.now(),
            serverTime: Number(msg.serverTime) || Date.now(),
          });

          if (action === 'pause') {
            showPartyNotice(`${byName} ha messo in pausa`, 2000);
          } else if (action === 'play') {
            showPartyNotice(`${byName} ha ripreso il video`, 2000);
          } else if (action === 'seek') {
            showPartyNotice(`${byName} è andato a ${formatTime(Number(msg.position) || 0)}`, 2000);
          }
          return;
        }

        if (msg.type === 'chat' && msg.message) {
          const chatItem = msg.message as WatchPartyChatMessage;
          const activeTyper = typingPeersRef.current[0];
          if (
            !chatItem.system &&
            chatOpenRef.current &&
            activeTyper &&
            activeTyper.peerId === chatItem.peerId &&
            typingBubbleRef.current
          ) {
            const rect = typingBubbleRef.current.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              pendingTypingMorphRef.current = {
                msgId: chatItem.id,
                peerId: chatItem.peerId,
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              };
              skipTypingExitPeerRef.current = chatItem.peerId;
            }
          }
          setTypingPeers((prev) => prev.filter((x) => x.peerId !== chatItem.peerId));
          setPartyChat((prev) => [...prev.slice(-49), chatItem]);
          if (!chatOpenRef.current) {
            if (!chatItem.system && chatItem.peerId !== partySession.peerId) {
              setUnreadChat((n) => n + 1);
              if (partyFloatingBubblesRef.current) {
                pushFloatingBubble(chatItem.name, chatItem.color, chatItem.text, chatItem.avatar);
              }
            } else if (chatItem.system) {
              showPartyNotice(chatItem.text, 2400);
            }
          }
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        setPartyConnected(false);
        if (wsPingRef.current) {
          window.clearInterval(wsPingRef.current);
          wsPingRef.current = null;
        }
        if (!disposed) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
        }
      };
    };

    const handleNetworkWake = () => {
      if (disposed) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        reconnectAttempt = 0;
        connect(hasConnectedOnce);
      } else if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send('ping');
        } catch {
        }
      }
    };

    const handleVisibilityWake = () => {
      if (document.visibilityState === 'visible') {
        handleNetworkWake();
      }
    };

    window.addEventListener('online', handleNetworkWake);
    document.addEventListener('visibilitychange', handleVisibilityWake);

    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', handleNetworkWake);
      document.removeEventListener('visibilitychange', handleVisibilityWake);
      if (wsPingRef.current) window.clearInterval(wsPingRef.current);
      if (wsReconnectRef.current) window.clearTimeout(wsReconnectRef.current);
      if (partyNoticeTimerRef.current) window.clearTimeout(partyNoticeTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (typingEmitTimerRef.current) window.clearTimeout(typingEmitTimerRef.current);
      typingPeersTimersRef.current.forEach((t) => window.clearTimeout(t));
      typingPeersTimersRef.current.clear();
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'left');
        } catch {
        }
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partySession?.code, partySession?.peerId]);

  const scrollChatToBottom = (smooth = true) => {
    const list = chatScrollRef.current;
    if (!list) return;
    const target = Math.max(0, list.scrollHeight - list.clientHeight);
    if (target <= 0) return;
    if (smooth) {
      list.scrollTo({ top: target, behavior: 'smooth' });
    } else {
      list.scrollTop = target;
    }
  };

  const lastChatMsg = partyChat.length > 0 ? partyChat[partyChat.length - 1] : null;
  const lastChatMsgId = lastChatMsg?.id || '';
  const lastChatMsgIsOwn = Boolean(
    lastChatMsg && partySession && lastChatMsg.peerId === partySession.peerId
  );

  useEffect(() => {
    if (!chatOpen) {
      chatWasOpenRef.current = false;
      return;
    }
    setUnreadChat(0);
    setFloatingBubbles([]);
    const justOpened = !chatWasOpenRef.current;
    chatWasOpenRef.current = true;
    if (justOpened || lastChatMsgIsOwn) {
      isChatNearBottomRef.current = true;
    }
    if (!isChatNearBottomRef.current) return;

    const useSmooth = !justOpened;
    const rafId = window.requestAnimationFrame(() => {
      scrollChatToBottom(useSmooth);
    });
    const settleTimer = window.setTimeout(() => {
      if (isChatNearBottomRef.current) {
        scrollChatToBottom(useSmooth);
      }
    }, 150);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
    };
  }, [chatOpen, lastChatMsgId, lastChatMsgIsOwn, typingPeers.length]);

  useEffect(() => {
    if (!partySession || !partyConnected || !chatOpen) return;

    const markVisibleMessagesSeen = () => {
      if (document.visibilityState !== 'visible') return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;

      const toMark: string[] = [];
      for (const m of partyChat) {
        if (m.system || m.peerId === partySession.peerId) continue;
        if (sentSeenIdsRef.current.has(m.id)) continue;
        if (Array.isArray(m.seenBy) && m.seenBy.includes(partySession.peerId)) {
          sentSeenIdsRef.current.add(m.id);
          continue;
        }
        toMark.push(m.id);
      }

      if (toMark.length > 0) {
        toMark.forEach((id) => sentSeenIdsRef.current.add(id));
        ws.send(JSON.stringify({ type: 'seen', msgIds: toMark }));
      }
    };

    markVisibleMessagesSeen();
    document.addEventListener('visibilitychange', markVisibleMessagesSeen);
    return () => document.removeEventListener('visibilitychange', markVisibleMessagesSeen);
  }, [partySession, partyConnected, chatOpen, partyChat]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (request) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [request]);

  const streamKey = request
    ? `${request.titleId}:${request.slug}:${request.episode?.id ?? 'movie'}:${request.isTrailer ? 'trailer' : 'full'}`
    : '';

  useEffect(() => {
    const activeReq = requestRef.current;
    if (!streamKey || !activeReq) return;
    const ctrl = new AbortController();
    const video = videoRef.current;
    setLoading(true);
    setErrorMsg('');
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setScrubbing(false);
    scrubbingRef.current = false;
    scrubValueRef.current = null;
    setQualityLevels([]);
    setActiveQuality(-1);
    setCurrentAutoHeight(0);
    setPlaybackRate(1);
    setFitMode('contain');
    setAudioTracks([]);
    setSubTracks([]);
    setActiveAudio(-1);
    setActiveSub(-1);
    setActiveCueLines([]);
    setOpenMenu('none');
    bumpHud(true);

    const cleanupHls = () => {
      isUnloadingStreamRef.current = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      window.setTimeout(() => {
        isUnloadingStreamRef.current = false;
      }, 0);
    };

    cleanupHls();

    const offlineUrl = !activeReq.isTrailer
      ? getOfflineHlsUrlRef.current(activeReq.titleId, activeReq.episode?.id ?? null)
      : null;
    setIsOfflinePlayback(Boolean(offlineUrl));

    const streamReq = activeReq.isTrailer
      ? fetchPreviewStream(activeReq.titleId, activeReq.slug, ctrl.signal)
      : offlineUrl
        ? Promise.resolve({ hlsUrl: offlineUrl })
        : fetchStreamUrl(activeReq.titleId, activeReq.episode?.id ?? null, false, ctrl.signal);

    let offlineFallbackAttempted = false;

    streamReq
      .then((res) => {
        if (ctrl.signal.aborted || !video) return;
        const streamUrl = res.hlsUrl;

        const seekToResume = () => {
          const activeParty = partySessionRef.current;
          if (activeParty) {
            const authSync = pendingSyncRef.current || lastRemoteSyncRef.current;
            if (authSync) {
              applyRemotePlayback(authSync);
              return;
            }
            if (activeReq.resumeAt && activeReq.resumeAt > 5) {
              video.currentTime = activeReq.resumeAt;
              setCurrentTime(activeReq.resumeAt);
            }
            video.playbackRate = 1;
            // Never auto-play when joining an existing Watch Party before room_state confirms playing
            if (!activeParty.isCreator || activeParty.initialPlaying === false) {
              video.pause();
              setPlaying(false);
              setLoading(false);
              bumpHud(true);
              return;
            }
            video.play().catch(() => {
              setLoading(false);
              bumpHud(true);
            });
            return;
          }
          if (activeReq.resumeAt && activeReq.resumeAt > 5) {
            video.currentTime = activeReq.resumeAt;
          }
          video.playbackRate = 1;
          video.play().catch(() => {
            setLoading(false);
            bumpHud(true);
          });
        };

        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 60,
            capLevelToPlayerSize: false,
            abrEwmaDefaultEstimate: 50_000_000,
          });
          hlsRef.current = hls;
          hls.loadSource(streamUrl);
          hls.attachMedia(video);

          const syncHlsAudioTracks = () => {
            const aTracks = (hls.audioTracks || [])
              .map((t, i) => ({
                idx: i,
                lang: t.lang || '',
                label: formatMediaTrackLabel(t.name, t.lang, `Audio ${i + 1}`),
              }))
              .sort((a, b) => {
                const pa = trackPriority(a.label, a.lang);
                const pb = trackPriority(b.label, b.lang);
                return pa !== pb ? pa - pb : a.label.localeCompare(b.label);
              });
            setAudioTracks(aTracks);
            setActiveAudio(hls.audioTrack);
          };

          const syncHlsSubTracks = () => {
            const sTracks = (hls.subtitleTracks || [])
              .map((t, i) => ({
                idx: i,
                lang: t.lang || '',
                label: formatMediaTrackLabel(t.name, t.lang, `Sottotitoli ${i + 1}`),
              }))
              .sort((a, b) => {
                const pa = trackPriority(a.label, a.lang);
                const pb = trackPriority(b.label, b.lang);
                return pa !== pb ? pa - pb : a.label.localeCompare(b.label);
              });
            setSubTracks(sTracks);
          };

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setLoading(false);
            const qLevels = (hls.levels || [])
              .map((lvl, i) => ({
                idx: i,
                height: lvl.height || 0,
                bitrate: lvl.bitrate || 0,
                label: lvl.height ? `${lvl.height}p` : `Livello ${i + 1}`,
              }))
              .sort((a, b) => (b.height !== a.height ? b.height - a.height : b.bitrate - a.bitrate));
            setQualityLevels(qLevels.map(({ idx, height, label }) => ({ idx, height, label })));
            setActiveQuality(-1);

            // "Auto" always locks onto the highest available quality level immediately
            const bestLevel = qLevels[0];
            if (bestLevel) {
              hls.startLevel = bestLevel.idx;
              hls.currentLevel = bestLevel.idx;
              hls.loadLevel = bestLevel.idx;
              if (bestLevel.height) setCurrentAutoHeight(bestLevel.height);
            }

            syncHlsAudioTracks();
            syncHlsSubTracks();
            hls.subtitleTrack = -1;
            hls.subtitleDisplay = false;
            setActiveSub(-1);

            seekToResume();
          });

          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => syncHlsAudioTracks());
          hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => syncHlsSubTracks());
          hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
            const lvl = hls.levels?.[data.level];
            if (lvl?.height) setCurrentAutoHeight(lvl.height);
          });
          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, data) => setActiveAudio(data.id));
          hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, (_, data) => setActiveSub(data.id));

          hls.on(Hls.Events.ERROR, (_, data) => {
            if (!data.fatal) return;
            if (offlineUrl && !offlineFallbackAttempted && data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              offlineFallbackAttempted = true;
              setIsOfflinePlayback(false);
              fetchStreamUrl(activeReq.titleId, activeReq.episode?.id ?? null, false, ctrl.signal)
                .then((fallbackRes) => {
                  if (ctrl.signal.aborted || hlsRef.current !== hls) return;
                  hls.loadSource(fallbackRes.hlsUrl);
                  hls.startLoad();
                })
                .catch(() => {
                  setErrorMsg('Impossibile riprodurre il download locale o lo stream online.');
                  setLoading(false);
                });
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              setErrorMsg('Impossibile riprodurre questo stream. Riprova tra qualche secondo.');
              setLoading(false);
            }
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = streamUrl;
          video.addEventListener(
            'loadedmetadata',
            () => {
              setLoading(false);
              seekToResume();
            },
            { once: true }
          );
        } else {
          setErrorMsg('Il tuo browser non supporta lo streaming HLS.');
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setErrorMsg(err instanceof Error ? err.message : 'Stream non disponibile');
        setLoading(false);
      });

    return () => {
      ctrl.abort();
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
      if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
      if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current);
      cleanupHls();
    };
  }, [streamKey]);

  useEffect(() => {
    if (!request) return;
    const interval = window.setInterval(() => {
      persistCurrentProgressRef.current();
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [request]);

  useEffect(() => {
    if (openMenu === 'none') return;
    return registerBackHandler(() => {
      setOpenMenu('none');
      bumpHud();
    });
  }, [openMenu]);

  useEffect(() => {
    const onFs = () => {
      const docAny = document as unknown as { webkitFullscreenElement?: Element | null };
      const nextFs = Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);
      setIsFs(nextFs);
      if (!nextFs) {
        setChatInputFocused(false);
        kbSeenOpenRef.current = false;
        try {
          screen.orientation?.unlock?.();
        } catch {
        }
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
      try {
        screen.orientation?.unlock?.();
      } catch {
      }
    };
  }, []);

  // Track mobile landscape orientation & visualViewport keyboard geometry for custom Typing PiP
  useEffect(() => {
    if (!request) return;

    const computeMetrics = () => {
      const vv = window.visualViewport;
      const vw = Math.round(vv ? vv.width : window.innerWidth);
      const vh = Math.round(vv ? vv.height : window.innerHeight);
      const topOffset = Math.round(vv ? vv.offsetTop : 0);
      const isLandscapeNow =
        window.matchMedia('(orientation: landscape)').matches || vw > vh;
      const isTouchOrCompact =
        window.matchMedia('(pointer: coarse)').matches ||
        Math.min(window.screen.width, window.screen.height) <= 560 ||
        Math.min(window.innerWidth, window.innerHeight) <= 520;
      const mobileLand = isLandscapeNow && isTouchOrCompact;
      setIsMobileLandscape(mobileLand);

      if (!mobileLand) {
        if (chatInputFocused) setChatInputFocused(false);
        kbSeenOpenRef.current = false;
        return;
      }

      if (!chatInputFocused) {
        baselineLandscapeHRef.current = Math.max(window.innerHeight, vh);
        kbSeenOpenRef.current = false;
        return;
      }

      const fullH = Math.max(baselineLandscapeHRef.current || window.innerHeight, vh);
      const keyboardShrankViewport = vh < fullH - 80;

      if (keyboardShrankViewport) {
        kbSeenOpenRef.current = true;
      } else if (kbSeenOpenRef.current && vh >= fullH - 48) {
        kbSeenOpenRef.current = false;
        if (videoPaneRef.current) {
          pipFlipStartRef.current = videoPaneRef.current.getBoundingClientRect();
        }
        chatInputRef.current?.blur();
        setChatInputFocused(false);
        return;
      }

      // Use real visualViewport height above keyboard when reported; otherwise clean upper 38% band
      const stageH = keyboardShrankViewport
        ? Math.max(118, Math.round(vh))
        : Math.max(134, Math.min(172, Math.round(fullH * 0.38)));
      const pipH = Math.max(88, Math.min(128, stageH - 16));
      const pipW = Math.min(Math.round(pipH * (16 / 9)), Math.round(vw * 0.34));

      setPipMetrics({ stageH, pipW, pipH, topOffset });
    };

    computeMetrics();
    window.addEventListener('resize', computeMetrics);
    window.visualViewport?.addEventListener('resize', computeMetrics);
    window.visualViewport?.addEventListener('scroll', computeMetrics);
    return () => {
      window.removeEventListener('resize', computeMetrics);
      window.visualViewport?.removeEventListener('resize', computeMetrics);
      window.visualViewport?.removeEventListener('scroll', computeMetrics);
    };
  }, [request, isFs, chatInputFocused]);

  const typingPip = Boolean(isPartyActive && chatOpen && isFs && isMobileLandscape && chatInputFocused);

  // Smooth GPU-only FLIP transition when entering/exiting custom Landscape Fullscreen Typing PiP
  useLayoutEffect(() => {
    const pane = videoPaneRef.current;
    const startRect = pipFlipStartRef.current;
    pipFlipStartRef.current = null;
    if (!pane || !startRect || startRect.width <= 0 || startRect.height <= 0) return;

    pipFlipCtrlRef.current?.stop();
    pane.style.transform = '';
    pane.style.transformOrigin = 'top left';
    const endRect = pane.getBoundingClientRect();
    if (endRect.width <= 0 || endRect.height <= 0) return;

    const dx = startRect.left - endRect.left;
    const dy = startRect.top - endRect.top;
    const sx = startRect.width / endRect.width;
    const sy = startRect.height / endRect.height;

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01) {
      pane.style.transformOrigin = '';
      return;
    }

    const ctrl = animate(
      pane,
      {
        x: [dx, 0],
        y: [dy, 0],
        scaleX: [sx, 1],
        scaleY: [sy, 1],
      },
      { duration: 0.36, ease: [0.22, 1, 0.36, 1] }
    );
    pipFlipCtrlRef.current = ctrl;
    ctrl.then(() => {
      if (pipFlipCtrlRef.current === ctrl && videoPaneRef.current) {
        videoPaneRef.current.style.transform = '';
        videoPaneRef.current.style.transformOrigin = '';
      }
    });
  }, [typingPip]);

  const syncChatInputHeight = (overrideVal?: string) => {
    const el = chatInputRef.current;
    if (!el) return;
    const val = overrideVal !== undefined ? overrideVal : el.value;
    el.style.height = '';
    if (!val) return;
    const baseH = typingPip ? 36 : 40;
    const maxH = typingPip ? 54 : 96;
    const borderY = el.offsetHeight - el.clientHeight;
    const needed = el.scrollHeight + borderY;
    if (needed > baseH + 1) {
      el.style.height = `${Math.min(needed, maxH)}px`;
    }
  };

  useLayoutEffect(() => {
    if (!chatOpen) return;
    syncChatInputHeight(chatDraft);
    const rafId = window.requestAnimationFrame(() => syncChatInputHeight());
    const onResize = () => syncChatInputHeight();
    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typingPip, isMobileLandscape, chatOpen, chatDraft]);

  useEffect(() => {
    if (!chatOpen) return;
    if (typingPip) {
      setRoomDrawerOpen(false);
      setOpenMenu('none');
    }
    if (!isChatNearBottomRef.current) return;
    const rafId = window.requestAnimationFrame(() => scrollChatToBottom(true));
    const tId = window.setTimeout(() => {
      if (isChatNearBottomRef.current) scrollChatToBottom(true);
    }, 140);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(tId);
    };
  }, [chatOpen, typingPip, pipMetrics.stageH, replyingTo]);

  // Tighten wrapped multi-line chat bubbles so line 1 has zero wasted right-side gap
  useLayoutEffect(() => {
    if (!chatOpen) return;
    const container = chatScrollRef.current;
    if (!container) return;

    const tightenBubbles = () => {
      const rows = Array.from(container.querySelectorAll<HTMLElement>('.velaMsgTextRow')).filter(
        (row) => row.closest<HTMLElement>('.velaMsgInner')?.dataset.morphing !== '1'
      );
      if (rows.length === 0) return;

      // Phase 1: reset widths in one batch
      for (const row of rows) {
        if (row.style.width) row.style.width = '';
      }

      // Phase 2: measure all rows in one read pass (zero interleaved read/write reflow)
      const range = document.createRange();
      const pendingWrites: Array<{ row: HTMLElement; widthPx: number; beforeH: number }> = [];
      for (const row of rows) {
        const textEl = row.querySelector<HTMLElement>('.velaMsgText');
        if (!textEl) continue;
        const rowRect = row.getBoundingClientRect();
        const unscaledRowW = row.offsetWidth;
        const beforeH = row.offsetHeight;
        if (unscaledRowW <= 0 || rowRect.width <= 0 || beforeH <= 0) continue;

        const scaleX = rowRect.width / unscaledRowW || 1;
        range.selectNodeContents(textEl);
        const rects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 0.5 && r.height > 0.5
        );
        if (rects.length < 2) continue;

        let minTop = Infinity;
        let maxBottom = -Infinity;
        let maxRight = rowRect.left;
        for (const r of rects) {
          if (r.top < minTop) minTop = r.top;
          if (r.bottom > maxBottom) maxBottom = r.bottom;
          if (r.right > maxRight) maxRight = r.right;
        }
        const phantom = row.querySelector<HTMLElement>('.velaMsgTimePhantom');
        if (phantom) {
          const pRect = phantom.getBoundingClientRect();
          if (pRect.width > 0 && pRect.right > maxRight) {
            maxRight = pRect.right;
          }
        }

        const scaleY = beforeH > 0 ? rowRect.height / beforeH || 1 : 1;
        const unscaledSpanH = (maxBottom - minTop) / scaleY;
        if (unscaledSpanH < 26) continue;

        const usedW = (maxRight - rowRect.left) / scaleX;
        if (usedW > 0 && unscaledRowW - usedW > 6) {
          pendingWrites.push({ row, widthPx: Math.ceil(usedW) + 3, beforeH });
        }
      }

      // Phase 3: apply all width writes in one batch
      for (const { row, widthPx } of pendingWrites) {
        row.style.width = `${widthPx}px`;
      }

      // Phase 4: safety check — never allow tightening to introduce an extra line break
      for (const { row, beforeH } of pendingWrites) {
        if (row.offsetHeight > beforeH + 1) {
          row.style.width = '';
        }
      }
    };

    tightenBubbles();

    // Silky morph from typing bubble -> newly arrived message bubble (zero snap / zero overlap)
    const morph = pendingTypingMorphRef.current;
    if (morph) {
      const msgEl = container.querySelector<HTMLElement>(`[data-msg-id="${morph.msgId}"]`);
      const innerEl = msgEl?.querySelector<HTMLElement>('.velaMsgInner');
      if (innerEl) {
        pendingTypingMorphRef.current = null;
        const endW = innerEl.offsetWidth;
        const endH = innerEl.offsetHeight;
        const textRowEl = innerEl.querySelector<HTMLElement>('.velaMsgTextRow');
        const prevTextMinW = textRowEl?.style.minWidth || '';
        const lockedTextW = textRowEl ? textRowEl.offsetWidth : 0;

        if (endW > 0 && endH > 0 && (Math.abs(endW - morph.width) > 2 || Math.abs(endH - morph.height) > 2)) {
          innerEl.dataset.morphing = '1';
          if (textRowEl && lockedTextW > 0) {
            textRowEl.style.minWidth = `${lockedTextW}px`;
          }
          innerEl.style.overflow = 'hidden';
          innerEl.style.boxSizing = 'border-box';
          const contentNodes = Array.from(
            innerEl.querySelectorAll<HTMLElement>('.velaMsgMeta, .velaQuotedMsg, .velaMsgTextRow')
          );
          contentNodes.forEach((n) => {
            n.style.opacity = '0';
          });

          const boxCtrl = animate(
            innerEl,
            {
              width: [`${morph.width}px`, `${endW}px`],
              height: [`${morph.height}px`, `${endH}px`],
            },
            { duration: 0.28, ease: [0.22, 1, 0.36, 1] }
          );
          contentNodes.forEach((n) => {
            animate(
              n,
              { opacity: [0, 1], y: [3, 0] },
              { duration: 0.2, delay: 0.06, ease: [0.22, 1, 0.36, 1] }
            );
          });
          boxCtrl.then(() => {
            delete innerEl.dataset.morphing;
            innerEl.style.width = '';
            innerEl.style.height = '';
            innerEl.style.overflow = '';
            innerEl.style.boxSizing = '';
            if (textRowEl) {
              textRowEl.style.minWidth = prevTextMinW;
            }
            contentNodes.forEach((n) => {
              n.style.opacity = '';
              n.style.transform = '';
            });
            tightenBubbles();
          });
        }
      }
    }

    const rafId = window.requestAnimationFrame(() => {
      skipTypingExitPeerRef.current = null;
      tightenBubbles();
    });
    let ro: ResizeObserver | null = null;
    let resizeDebounce: number | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (resizeDebounce !== null) window.clearTimeout(resizeDebounce);
        resizeDebounce = window.setTimeout(() => {
          resizeDebounce = null;
          tightenBubbles();
          if (isChatNearBottomRef.current) {
            scrollChatToBottom(true);
          }
        }, 120);
      });
      ro.observe(container);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeDebounce !== null) window.clearTimeout(resizeDebounce);
      ro?.disconnect();
    };
  }, [chatOpen, partyChat, isMobileLandscape, typingPip]);

  useEffect(() => {
    const aside = sheetAsideRef.current;
    if (!aside) return;
    if (sheetHeightPx !== null && chatOpen && !isMobileLandscape) {
      aside.style.setProperty('--sheet-h', `${sheetHeightPx}px`);
    } else if (!isSheetDragging) {
      aside.style.removeProperty('--sheet-h');
    }
  }, [sheetHeightPx, chatOpen, isMobileLandscape, isSheetDragging]);

  useEffect(() => {
    if (!chatOpen || isMobileLandscape) {
      setSheetHeightPx(null);
      setIsSheetDragging(false);
    }
  }, [chatOpen, isMobileLandscape]);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skip(-skipSeconds);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skip(skipSeconds);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        if (videoRef.current) {
          const next = !videoRef.current.muted;
          videoRef.current.muted = next;
          setMuted(next);
          bumpHud();
        }
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          const delta = e.key === 'ArrowUp' ? 0.1 : -0.1;
          const nextVol = Math.max(0, Math.min(1, Math.round((v.volume + delta) * 100) / 100));
          v.volume = nextVol;
          if (nextVol > 0 && v.muted) {
            v.muted = false;
            setMuted(false);
          } else if (nextVol === 0) {
            v.muted = true;
            setMuted(true);
          }
          setVolume(nextVol);
          bumpHud();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const guardPartyControl = (): boolean => {
    if (canControlParty) return true;
    showPartyNotice("Solo l'host può controllare la riproduzione");
    bumpHud();
    return false;
  };

  const togglePlay = () => {
    if (!guardPartyControl()) return;
    const v = videoRef.current;
    if (!v) return;
    suppressPlayPauseSyncUntilRef.current = Date.now() + 400;
    if (v.paused) {
      intendedPlayingRef.current = true;
      v.play().catch(() => {});
      triggerPlayRipple(true);
      sendPartySync('play', { playing: true, position: v.currentTime });
      bumpHud();
    } else {
      intendedPlayingRef.current = false;
      v.pause();
      triggerPlayRipple(false);
      sendPartySync('pause', { playing: false, position: v.currentTime });
      bumpHud(true);
    }
  };

  const handleSwitchSettingsTab = (nextTab: SettingsTab) => {
    if (nextTab === openMenu) return;
    const animEl = settingsAnimRef.current;
    if (animEl && openMenu !== 'none') {
      settingsAnimCtrlRef.current?.stop();
      settingsFromHRef.current = Math.ceil(animEl.offsetHeight);
    }
    setOpenMenu(nextTab);
    bumpHud(true);
  };

  useLayoutEffect(() => {
    if (openMenu === 'none') {
      settingsFromHRef.current = null;
      settingsAnimCtrlRef.current?.stop();
      return;
    }
    const fromH = settingsFromHRef.current;
    if (fromH === null) return;
    settingsFromHRef.current = null;

    const animEl = settingsAnimRef.current;
    const measureEl = settingsBodyRef.current;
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
      { duration: 0.28, ease: [0.22, 1, 0.36, 1] }
    );
    settingsAnimCtrlRef.current = ctrl;
    ctrl.then(() => {
      if (settingsAnimCtrlRef.current === ctrl && settingsAnimRef.current) {
        settingsAnimRef.current.style.height = '';
        settingsAnimRef.current.style.overflow = '';
      }
    });
  }, [openMenu]);

  const skip = (delta: number) => {
    if (!guardPartyControl()) return;
    const v = videoRef.current;
    if (!v) return;
    const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Math.max(duration, v.currentTime + Math.max(0, delta));
    const nextT = Math.max(0, Math.min(maxDur, v.currentTime + delta));
    const wasPlaying = !v.paused && !v.ended;
    v.currentTime = nextT;
    setCurrentTime(nextT);
    sendPartySync('seek', { playing: wasPlaying, position: nextT });

    const dir: 'back' | 'forward' = delta >= 0 ? 'forward' : 'back';
    const now = Date.now();
    const prev = skipAccumRef.current;
    const total = prev.dir === dir && now < prev.expiresAt ? prev.total + Math.abs(delta) : Math.abs(delta);
    skipAccumRef.current = { dir, total, expiresAt: now + 1100 };

    setSkipFeedback((cur) => ({
      dir,
      total,
      pulse: (cur?.pulse || 0) + 1,
    }));

    if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    skipToastTimerRef.current = window.setTimeout(() => {
      setSkipFeedback(null);
      skipAccumRef.current = { dir: 'forward', total: 0, expiresAt: 0 };
    }, 1100);
    bumpHud();
  };

  const handleVideoSurfaceTap = (
    clientX: number,
    target: HTMLElement | null,
    paneEl: HTMLElement
  ) => {
    if (
      typingPip ||
      pipPointerDownActiveRef.current ||
      Date.now() < pipExitGuardUntilRef.current
    ) {
      pipPointerDownActiveRef.current = false;
      if (typingPip) {
        pipExitGuardUntilRef.current = Date.now() + 650;
        if (videoPaneRef.current) {
          pipFlipStartRef.current = videoPaneRef.current.getBoundingClientRect();
        }
        chatInputRef.current?.blur();
        setChatInputFocused(false);
      }
      return;
    }
    if (
      target?.closest(
        'button, input, a, [role="slider"], .sincroProgressRow, .velaSettingsPanel, .velaChatBubbles'
      )
    ) {
      return;
    }
    if (openMenu !== 'none') {
      setOpenMenu('none');
      bumpHud();
      return;
    }
    const rect = paneEl.getBoundingClientRect();
    const relX = rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5;
    const tapSide: 'left' | 'right' | 'center' =
      relX < 0.36 ? 'left' : relX > 0.64 ? 'right' : 'center';
    const now = Date.now();

    if (tapSide === 'center') {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = { time: 0, side: 'center' };
      togglePlay();
      return;
    }

    const activeAccum = skipAccumRef.current;
    const matchesActiveDir =
      now < activeAccum.expiresAt &&
      ((tapSide === 'left' && activeAccum.dir === 'back') ||
        (tapSide === 'right' && activeAccum.dir === 'forward'));

    if (matchesActiveDir) {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      skip(tapSide === 'left' ? -skipSeconds : skipSeconds);
      return;
    }

    if (
      lastTapRef.current.side === tapSide &&
      now - lastTapRef.current.time < 360
    ) {
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = { time: 0, side: 'center' };
      skip(tapSide === 'left' ? -skipSeconds : skipSeconds);
      return;
    }

    lastTapRef.current = { time: now, side: tapSide };
    if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current);
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      if (hudVisible) {
        setHudVisible(false);
      } else {
        bumpHud();
      }
    }, 240);
  };

  const handleSetFitMode = (mode: VideoFitMode) => {
    setFitMode(mode);
    bumpHud(true);
  };

  const handleSetSpeed = (rate: number) => {
    if (!guardPartyControl()) return;
    setPlaybackRate(rate);
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
    sendPartySync('rate', {
      playing: Boolean(v && !v.paused && !v.ended),
      playbackRate: rate,
    });
    bumpHud(true);
  };

  const handleSetQuality = (idx: number) => {
    setActiveQuality(idx);
    const hls = hlsRef.current;
    if (hls) {
      if (idx === -1) {
        const best = qualityLevels[0];
        const bestIdx = best ? best.idx : -1;
        hls.currentLevel = bestIdx;
        hls.loadLevel = bestIdx;
        if (best?.height) setCurrentAutoHeight(best.height);
      } else {
        hls.currentLevel = idx;
      }
    }
    bumpHud(true);
  };

  const handleSetAudio = (idx: number) => {
    if (hlsRef.current) {
      hlsRef.current.audioTrack = idx;
    }
    setActiveAudio(idx);
    bumpHud(true);
  };

  // Render active WebVTT cues in our own cinema overlay so subtitles never hide behind HUD controls
  useEffect(() => {
    const v = videoRef.current;
    if (!v || activeSub === -1) {
      setActiveCueLines([]);
      if (v?.textTracks) {
        for (let i = 0; i < v.textTracks.length; i++) {
          v.textTracks[i].mode = 'disabled';
        }
      }
      return;
    }

    const readCues = () => {
      const tracks = v.textTracks;
      const targetMeta = hlsRef.current?.subtitleTracks?.[activeSub];
      const lines: string[] = [];
      for (let i = 0; i < tracks.length; i++) {
        const tt = tracks[i];
        const isTarget =
          targetMeta &&
          (tt.label === targetMeta.name ||
            (tt.language && targetMeta.lang && tt.language === targetMeta.lang));
        if (isTarget || tracks.length === 1) {
          if (tt.mode !== 'hidden') tt.mode = 'hidden';
          if (tt.activeCues) {
            for (let c = 0; c < tt.activeCues.length; c++) {
              const cue = tt.activeCues[c] as VTTCue;
              if (typeof cue?.text === 'string') {
                const cleaned = cue.text.replace(/<[^>]+>/g, '').trim();
                if (cleaned) lines.push(cleaned);
              }
            }
          }
        } else if (tt.mode !== 'disabled') {
          tt.mode = 'disabled';
        }
      }
      setActiveCueLines(lines);
    };

    const bindTrackListeners = () => {
      readCues();
      for (let i = 0; i < v.textTracks.length; i++) {
        v.textTracks[i].addEventListener('cuechange', readCues);
      }
    };

    bindTrackListeners();
    v.textTracks.addEventListener('addtrack', bindTrackListeners);
    const poll = window.setInterval(readCues, 350);

    return () => {
      window.clearInterval(poll);
      v.textTracks.removeEventListener('addtrack', bindTrackListeners);
      for (let i = 0; i < v.textTracks.length; i++) {
        v.textTracks[i].removeEventListener('cuechange', readCues);
      }
    };
  }, [activeSub, subTracks.length]);

  const handleSetSub = (idx: number) => {
    if (hlsRef.current) {
      hlsRef.current.subtitleTrack = idx;
      hlsRef.current.subtitleDisplay = false;
    }
    if (idx === -1) {
      setActiveCueLines([]);
    }
    setActiveSub(idx);
    bumpHud(true);
  };

  const toggleFullscreen = async () => {
    const st = stageRef.current as
      | (HTMLDivElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        })
      | null;
    if (!st) return;

    const docAny = document as unknown as {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const isCurrentlyFs = Boolean(document.fullscreenElement || docAny.webkitFullscreenElement);

    if (isCurrentlyFs) {
      try {
        screen.orientation?.unlock?.();
      } catch {
      }
      if (document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {});
      } else if (docAny.webkitExitFullscreen) {
        try {
          await docAny.webkitExitFullscreen();
        } catch {
        }
      }
      return;
    }

    const isTouchMobile =
      window.matchMedia('(pointer: coarse)').matches ||
      Math.min(window.screen.width, window.screen.height) <= 640;

    let entered = false;
    if (st.requestFullscreen) {
      try {
        await st.requestFullscreen({ navigationUI: 'hide' });
        entered = true;
      } catch {
        try {
          await st.requestFullscreen();
          entered = true;
        } catch {
          entered = false;
        }
      }
    } else if (st.webkitRequestFullscreen) {
      try {
        await st.webkitRequestFullscreen();
        entered = true;
      } catch {
        entered = false;
      }
    } else if (videoRef.current) {
      const vAny = videoRef.current as HTMLVideoElement & {
        webkitEnterFullscreen?: () => void;
      };
      if (vAny.webkitEnterFullscreen) {
        try {
          vAny.webkitEnterFullscreen();
        } catch {
        }
      }
      return;
    }

    if (entered && isTouchMobile) {
      const orientationApi = screen.orientation as
        | (ScreenOrientation & { lock?: (orientation: string) => Promise<void> })
        | undefined;
      if (orientationApi && typeof orientationApi.lock === 'function') {
        const primaryLock =
          fullscreenOrientation === 'right'
            ? 'landscape-secondary'
            : fullscreenOrientation === 'sensor'
              ? 'landscape'
              : 'landscape-primary';
        try {
          await orientationApi.lock(primaryLock);
        } catch {
          if (primaryLock !== 'landscape') {
            try {
              await orientationApi.lock('landscape');
            } catch {
            }
          }
        }
      }
    }
  };

  const handleClose = () => {
    isUnloadingStreamRef.current = true;
    persistCurrentProgress();
    try {
      screen.orientation?.unlock?.();
    } catch {
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onClose();
  };

  const getPortraitSheetBounds = () => {
    const vh = Math.round(window.visualViewport?.height || window.innerHeight || 844);
    const minH = Math.round(Math.max(290, Math.min(390, vh * 0.44)));
    const rawMax = Math.round(Math.max(360, Math.min(480, vh * 0.57)));
    const maxH = Math.max(minH + 40, Math.min(rawMax, vh - 160));
    return { minH, maxH };
  };

  const handleToggleSheetExpand = () => {
    setSheetHeightPx(null);
    if (sheetAsideRef.current) {
      sheetAsideRef.current.style.removeProperty('--sheet-h');
    }
    setChatExpanded((v) => !v);
  };

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!chatOpen) return;
    if (window.innerWidth > window.innerHeight) return;
    const aside = sheetAsideRef.current;
    if (!aside) return;
    const { minH, maxH } = getPortraitSheetBounds();
    const startH = Math.round(aside.getBoundingClientRect().height) || (chatExpanded ? maxH : minH);
    sheetDragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startH,
      minH,
      maxH,
      lastH: startH,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
    }
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = sheetDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dy = d.startY - e.clientY;
    if (!d.moved) {
      if (Math.abs(dy) < 5) return;
      d.moved = true;
      setIsSheetDragging(true);
    }
    const nextH = Math.round(Math.max(d.minH, Math.min(d.maxH, d.startH + dy)));
    d.lastH = nextH;
    const aside = sheetAsideRef.current;
    if (aside) {
      aside.style.setProperty('--sheet-h', `${nextH}px`);
    }
  };

  const finishSheetDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = sheetDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    sheetDragRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
    }
    if (d.moved) {
      suppressHandleClickRef.current = true;
      setIsSheetDragging(false);
      setSheetHeightPx(d.lastH);
      setChatExpanded(d.lastH >= (d.minH + d.maxH) / 2);
      window.setTimeout(() => {
        suppressHandleClickRef.current = false;
      }, 260);
    }
  };

  const handleNextEpisode = () => {
    if (!request || !nextEpisode) return;
    if (!guardPartyControl()) return;
    persistCurrentProgress();
    const nextReq: PlaybackRequest = {
      ...request,
      episode: nextEpisode,
      resumeAt: 0,
    };
    sendPartySync('episode', {
      playing: true,
      position: 0,
      media: toPartyMedia(nextReq),
    });
    onChangeRequest(nextReq);
  };

  const handleSendChat = (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = chatDraft.trim();
    if (!text) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'chat',
        text,
        replyTo: replyingTo || undefined,
      })
    );
    setChatDraft('');
    setReplyingTo(null);
    emitTyping(false);
    isChatNearBottomRef.current = true;
    if (typingEmitTimerRef.current) window.clearTimeout(typingEmitTimerRef.current);
    if (chatInputRef.current) {
      chatInputRef.current.style.height = '';
    }
    window.requestAnimationFrame(() => scrollChatToBottom(true));
  };

  const handleReactMessage = (msgId: string, emoji: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'react', msgId, emoji }));
    setPickerMsgId(null);
    setTappedMsgId(null);
  };

  const handleChatTextChange = (val: string) => {
    setChatDraft(val);
    syncChatInputHeight(val);
    if (val.trim().length > 0) {
      emitTyping(true);
      if (typingEmitTimerRef.current) window.clearTimeout(typingEmitTimerRef.current);
      typingEmitTimerRef.current = window.setTimeout(() => emitTyping(false), 2200);
    } else {
      emitTyping(false);
    }
  };

  const copyTextReliable = async (value: string): Promise<boolean> => {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
    }

    try {
      const hostEl =
        (document.fullscreenElement as HTMLElement | null) ||
        stageRef.current ||
        dialogRef.current ||
        document.body;
      const prevFocused = document.activeElement as HTMLElement | null;

      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('aria-hidden', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.width = '2px';
      ta.style.height = '2px';
      ta.style.padding = '0';
      ta.style.border = 'none';
      ta.style.outline = 'none';
      ta.style.boxShadow = 'none';
      ta.style.background = 'transparent';
      ta.style.fontSize = '16px';
      ta.style.opacity = '0.01';
      ta.style.pointerEvents = 'none';

      hostEl.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, value.length);

      const hasSelection = ta.selectionEnd - ta.selectionStart >= value.length;
      const ok = hasSelection && document.execCommand('copy');

      hostEl.removeChild(ta);
      if (prevFocused && typeof prevFocused.focus === 'function' && prevFocused !== ta) {
        try {
          prevFocused.focus({ preventScroll: true });
        } catch {
        }
      }
      return Boolean(ok);
    } catch {
      return false;
    }
  };

  const handleCopyInvite = async () => {
    if (!partySession) return;
    const ok = await copyTextReliable(partySession.code);
    if (ok) {
      setCopiedInvite(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedInvite(false), 2000);
    } else {
      showPartyNotice(`Codice stanza: ${partySession.code}`);
    }
  };

  const handleShareInvite = async () => {
    if (!partySession) return;
    const bridge = (
      window as unknown as {
        VelaAndroid?: { shareText?: (title: string, text: string) => boolean };
      }
    ).VelaAndroid;
    if (bridge && typeof bridge.shareText === 'function') {
      try {
        if (bridge.shareText(`Watch Party · ${request?.titleName || 'Luma'}`, partySession.code)) {
          return;
        }
      } catch {
      }
    }
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Watch Party · ${request?.titleName || 'Luma'}`,
          text: partySession.code,
        });
        return;
      } catch (err: unknown) {
        // If user simply closed the native Android/iOS share sheet, do nothing
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    const ok = await copyTextReliable(partySession.code);
    showPartyNotice(
      ok ? `Codice copiato: ${partySession.code}` : `Codice stanza: ${partySession.code}`
    );
  };

  const handleTogglePartyPermissions = () => {
    if (!isPartyHost) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const next = !partyAllowAll;
    setPartyAllowAll(next);
    ws.send(JSON.stringify({ type: 'set_permissions', allowAllControls: next }));
    bumpHud(true);
  };

  const updateBuffered = (video: HTMLVideoElement) => {
    try {
      if (video.buffered.length > 0 && video.duration > 0) {
        for (let i = video.buffered.length - 1; i >= 0; i--) {
          if (video.buffered.start(i) <= video.currentTime + 1) {
            setBufferedEnd(video.buffered.end(i));
            return;
          }
        }
        setBufferedEnd(video.buffered.end(video.buffered.length - 1));
      }
    } catch {
    }
  };

  const qualityLabel =
    activeQuality === -1
      ? currentAutoHeight
        ? `Auto (${currentAutoHeight}p)`
        : 'Auto'
      : qualityLevels.find((q) => q.idx === activeQuality)?.label || 'Auto';

  const speedLabel = playbackRate === 1 ? 'Normale' : `${playbackRate}×`;
  const fitLabel = FIT_OPTIONS.find((f) => f.mode === fitMode)?.label || 'Adatta';
  const audioLabel = audioTracks.find((a) => a.idx === activeAudio)?.label || 'Predefinito';
  const subLabel =
    activeSub === -1
      ? 'Disattivati'
      : subTracks.find((s) => s.idx === activeSub)?.label || 'Attivi';

  const maxSec = duration > 0 ? duration : 100;
  const clampedTime = Math.min(currentTime, maxSec);
  const progressPct = maxSec > 0 ? Math.min(100, Math.max(0, (clampedTime / maxSec) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, Math.max(progressPct, (bufferedEnd / duration) * 100)) : 0;
  const isHudShown = hudVisible || errorMsg !== '' || openMenu !== 'none' || scrubbing;
  const memberList = useMemo(
    () =>
      partyMembers.length > 0
        ? partyMembers
        : partySession
          ? [
              {
                peerId: partySession.peerId,
                name: partySession.peerName,
                color: '#e50914',
                avatar: partySession.peerAvatar || '',
                joinedAt: 0,
                isHost: isPartyHost,
              },
            ]
          : [],
    [partyMembers, partySession, isPartyHost]
  );

  const renderedChatMessages = useMemo(() => {
    if (!partySession) return null;
    if (partyChat.length === 0) {
      return (
        <div className="playerChatEmpty">
          Nessun messaggio ancora. Scrivi qualcosa agli amici!
        </div>
      );
    }
    const activeTypingPeerId = typingPeers.length > 0 ? typingPeers[0].peerId : null;
    const otherPeers = memberList.filter((p) => p.peerId !== partySession.peerId);
    const memberAvatarByPeer = new Map<string, string>();
    for (const m of memberList) {
      if (m.avatar) memberAvatarByPeer.set(m.peerId, m.avatar);
    }

    return partyChat.map((m, idx) => {
      if (m.system) {
        return (
          <motion.div
            key={m.id}
            className="velaSystemMsg"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {m.text}
          </motion.div>
        );
      }
      const isOwn = m.peerId === partySession.peerId;
      const prevMsg = idx > 0 ? partyChat[idx - 1] : null;
      const nextMsg = idx < partyChat.length - 1 ? partyChat[idx + 1] : null;
      const isGrouped = Boolean(prevMsg && !prevMsg.system && prevMsg.peerId === m.peerId);
      const isLastInGroup = Boolean(!nextMsg || nextMsg.system || nextMsg.peerId !== m.peerId);
      const followedByTyping = Boolean(
        !isOwn &&
          idx === partyChat.length - 1 &&
          activeTypingPeerId &&
          activeTypingPeerId === m.peerId
      );
      const showMsgAvatar = isLastInGroup && !followedByTyping;
      const isMorphingFromTyping = pendingTypingMorphRef.current?.msgId === m.id;
      const senderAvatar =
        m.avatar || partyRoomAvatars[m.peerId] || memberAvatarByPeer.get(m.peerId) || '';
      const reactionEntries = Object.entries(m.reactions || {}).filter(
        ([, peers]) => Array.isArray(peers) && peers.length > 0
      );
      const hasReactions = reactionEntries.length > 0;
      const isTapped = tappedMsgId === m.id;
      const isPickerOpen = pickerMsgId === m.id;
      const { lead: msgLead, tail: msgTail, bindTail } = splitMessageTail(m.text);
      const seenOthers = (m.seenBy || []).filter((id) => id !== partySession.peerId);
      const isAllSeen =
        otherPeers.length > 0
          ? otherPeers.every((p) => seenOthers.includes(p.peerId))
          : seenOthers.length > 0;

      const renderTimeMeta = (isPhantom: boolean) => (
        <>
          <span>{formatClock(m.ts)}</span>
          {isOwn && (
            <svg
              width="16"
              height="14"
              viewBox="0 0 28 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`velaSeenIcon${isAllSeen ? ' seen' : ''}`}
              aria-hidden={isPhantom ? true : undefined}
              aria-label={isPhantom ? undefined : isAllSeen ? 'Visualizzato' : 'Inviato'}
            >
              <path d="M18 6 7 17l-5-5" />
              <path d="m26 6-11.5 11.5L13 16" />
            </svg>
          )}
        </>
      );

      return (
        <motion.div
          key={m.id}
          data-msg-id={m.id}
          initial={isMorphingFromTyping ? false : { opacity: 0, y: 4, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          style={{ transformOrigin: isOwn ? 'bottom right' : 'bottom left' }}
          className={`velaChatMsg${isOwn ? ' own' : partyShowAvatars ? ' hasAvatar' : ''}${
            isGrouped ? ' grouped' : ''
          }${isLastInGroup ? ' groupEnd' : ''}${
            followedByTyping ? ' followedByTyping' : ''
          }${hasReactions ? ' hasReactions' : ''}${isTapped ? ' tapped' : ''}${
            isPickerOpen ? ' pickerOpen' : ''
          }`}
          onTouchStart={(e) => {
            if (e.touches.length !== 1) return;
            const t = e.touches[0];
            swipeGestureRef.current = {
              el: e.currentTarget,
              startX: t.clientX,
              startY: t.clientY,
              isOwn,
              locked: null,
              armed: false,
              msg: { id: m.id, name: m.name, text: m.text },
            };
          }}
          onTouchMove={(e) => {
            const s = swipeGestureRef.current;
            if (!s || e.touches.length !== 1) return;
            const t = e.touches[0];
            const dx = t.clientX - s.startX;
            const dy = t.clientY - s.startY;

            if (s.locked === null) {
              if (Math.hypot(dx, dy) < 8) return;
              if (Math.abs(dy) > Math.abs(dx) * 0.9) {
                s.locked = 'scroll';
                return;
              }
              const validDir = s.isOwn ? dx < -6 : dx > 6;
              if (!validDir) {
                s.locked = 'scroll';
                return;
              }
              s.locked = 'swipe';
              s.el.classList.add('isSwiping');
            }

            if (s.locked !== 'swipe') return;

            const raw = s.isOwn ? Math.min(0, dx) : Math.max(0, dx);
            const abs = Math.abs(raw);
            const damped = 56 * (1 - Math.exp(-abs / 46));
            const signed = s.isOwn ? -damped : damped;
            const progress = Math.max(0, Math.min(1, (damped - 14) / 36));

            s.el.style.setProperty('--swipe-x', `${signed.toFixed(1)}px`);
            s.el.style.setProperty('--swipe-p', progress.toFixed(3));

            if (!s.armed && damped >= 40) {
              s.armed = true;
              s.el.classList.add('swipeArmed');
              if (partySwipeHaptics) {
                try {
                  const bridge = (
                    window as unknown as {
                      VelaAndroid?: { hapticTick?: () => void };
                    }
                  ).VelaAndroid;
                  if (bridge && typeof bridge.hapticTick === 'function') {
                    bridge.hapticTick();
                  } else {
                    navigator.vibrate?.(16);
                  }
                } catch {
                }
              }
            } else if (s.armed && damped < 36) {
              s.armed = false;
              s.el.classList.remove('swipeArmed');
            }
          }}
          onTouchEnd={() => {
            const s = swipeGestureRef.current;
            swipeGestureRef.current = null;
            if (!s) return;
            s.el.classList.remove('isSwiping', 'swipeArmed');
            s.el.style.removeProperty('--swipe-x');
            s.el.style.removeProperty('--swipe-p');
            if (s.locked === 'swipe') {
              suppressMsgClickUntilRef.current = Date.now() + 320;
            }
            if (s.armed) {
              setReplyingTo(s.msg);
              setTappedMsgId(null);
              setPickerMsgId(null);
              chatInputRef.current?.focus();
            }
          }}
          onTouchCancel={() => {
            const s = swipeGestureRef.current;
            swipeGestureRef.current = null;
            if (!s) return;
            s.el.classList.remove('isSwiping', 'swipeArmed');
            s.el.style.removeProperty('--swipe-x');
            s.el.style.removeProperty('--swipe-p');
          }}
        >
          <span className="velaSwipeReplyHint" aria-hidden="true">
            <Reply
              size={13.5}
              strokeWidth={2.3}
              className={!isOwn ? 'velaReplyIconMirrored' : undefined}
            />
          </span>

          {!isOwn && partyShowAvatars && (
            <div className="velaMsgAvatarSlot" aria-hidden="true">
              {showMsgAvatar && (
                <span
                  className="velaMsgAvatar"
                  style={{
                    backgroundColor: senderAvatar ? 'transparent' : m.color,
                  }}
                >
                  {senderAvatar ? (
                    <img
                      src={senderAvatar}
                      alt={m.name}
                      className="velaMsgAvatarImg"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    (m.name || '?').slice(0, 1).toUpperCase()
                  )}
                </span>
              )}
            </div>
          )}

          <div
            className="velaMsgInner"
            onClick={() => {
              if (Date.now() < suppressMsgClickUntilRef.current) return;
              setTappedMsgId((cur) => (cur === m.id ? null : m.id));
              if (pickerMsgId && pickerMsgId !== m.id) setPickerMsgId(null);
            }}
          >
            {!isOwn && !isGrouped && (
              <div className="velaMsgMeta">
                <span className="velaMsgUser" style={{ color: m.color }}>
                  {m.name}
                </span>
              </div>
            )}

            {m.replyTo && (
              <div className="velaQuotedMsg">
                <span className="velaQuotedUser">
                  {m.replyTo.name === partySession.peerName ? 'Tu' : m.replyTo.name}
                </span>
                <span className="velaQuotedText">{m.replyTo.text}</span>
              </div>
            )}

            <div className="velaMsgTextRow">
              <span className="velaMsgText">
                {msgLead}
                <span className={bindTail ? 'velaMsgTail' : 'velaMsgTailLoose'}>
                  {msgTail}
                  <span className="velaMsgTimePhantom" aria-hidden="true">
                    {renderTimeMeta(true)}
                  </span>
                </span>
              </span>
              <span className="velaMsgTimeInline">{renderTimeMeta(false)}</span>
            </div>
          </div>

          <div className="velaMsgActions">
            <button
              type="button"
              className="velaMsgActionBtn"
              aria-label="Reagisci al messaggio"
              onClick={(e) => {
                e.stopPropagation();
                setPickerMsgId((cur) => (cur === m.id ? null : m.id));
              }}
            >
              <SmilePlus size={14} />
            </button>
            <button
              type="button"
              className="velaMsgActionBtn"
              aria-label="Rispondi al messaggio"
              onClick={(e) => {
                e.stopPropagation();
                setReplyingTo({ id: m.id, name: m.name, text: m.text });
                setTappedMsgId(null);
                setPickerMsgId(null);
                chatInputRef.current?.focus();
              }}
            >
              <Reply size={14} className={!isOwn ? 'velaReplyIconMirrored' : undefined} />
            </button>
          </div>

          <AnimatePresence>
            {isPickerOpen && (
              <motion.div
                key={`picker-${m.id}`}
                className="velaReactPicker"
                initial={{ opacity: 0, scale: 0.78, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.8, y: 4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
              >
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="velaReactOption"
                    onClick={() => handleReactMessage(m.id, emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {hasReactions && (
              <div className="velaMsgReactions">
                {reactionEntries.map(([emoji, peers]) => {
                  const mine = peers.includes(partySession.peerId);
                  return (
                    <motion.button
                      key={emoji}
                      type="button"
                      initial={{ opacity: 0, scale: 0.65 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.65 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className={`velaReactionPill${mine ? ' mine' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReactMessage(m.id, emoji);
                      }}
                    >
                      <span>{emoji}</span>
                      {peers.length > 1 && <span>{peers.length}</span>}
                    </motion.button>
                  );
                })}
              </div>
            )}
          </AnimatePresence>
        </motion.div>
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    partySession,
    partyChat,
    typingPeers,
    memberList,
    partyRoomAvatars,
    partyShowAvatars,
    tappedMsgId,
    pickerMsgId,
    partySwipeHaptics,
  ]);

  return (
    <dialog
      ref={dialogRef}
      className="cineDialog playerDialog"
      aria-label={request ? `Player: ${request.titleName}` : 'Video Player'}
      onCancel={(e) => {
        e.preventDefault();
        if (playerPartyModalOpen) {
          setPlayerPartyModalOpen(false);
          return;
        }
        handleClose();
      }}
    >
      <div
        ref={stageRef}
        className={`playerWorkspace${isPartyActive && chatOpen ? ' hasSideChat' : ''}${
          chatExpanded ? ' chatExpanded' : ''
        }${typingPip ? ' isTypingPip' : ''}`}
        style={
          typingPip
            ? ({
                '--pip-stage-h': `${pipMetrics.stageH}px`,
                '--pip-w': `${pipMetrics.pipW}px`,
                '--pip-h': `${pipMetrics.pipH}px`,
                '--pip-top': `${pipMetrics.topOffset}px`,
              } as React.CSSProperties)
            : undefined
        }
      >
        <div
          ref={videoPaneRef}
          className="playerVideoPane"
          onMouseMove={() => bumpHud()}
          onPointerDown={(e) => {
            if (typingPip || Date.now() < pipExitGuardUntilRef.current) {
              // Guard against mobile blur-before-click race & slow taps so tapping PiP NEVER pauses video
              pipPointerDownActiveRef.current = true;
              pipExitGuardUntilRef.current = Date.now() + 650;
              videoTapStartRef.current = null;
              if (typingPip) {
                if (videoPaneRef.current) {
                  pipFlipStartRef.current = videoPaneRef.current.getBoundingClientRect();
                }
                chatInputRef.current?.blur();
                setChatInputFocused(false);
              }
            } else {
              pipPointerDownActiveRef.current = false;
              if (e.pointerType === 'touch' && e.isPrimary) {
                videoTapStartRef.current = {
                  pointerId: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  time: Date.now(),
                };
              } else {
                videoTapStartRef.current = null;
              }
            }
          }}
          onPointerUp={(e) => {
            const start = videoTapStartRef.current;
            if (!start || e.pointerType !== 'touch' || e.pointerId !== start.pointerId) return;
            videoTapStartRef.current = null;
            const dt = Date.now() - start.time;
            const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
            if (dt > 360 || dist > 26) return;
            const target = e.target as HTMLElement | null;
            if (
              target?.closest(
                'button, input, a, [role="slider"], .sincroProgressRow, .velaSettingsPanel, .velaChatBubbles'
              )
            ) {
              return;
            }
            lastTouchTapHandledAtRef.current = Date.now();
            handleVideoSurfaceTap(e.clientX, target, e.currentTarget);
          }}
          onPointerCancel={() => {
            videoTapStartRef.current = null;
          }}
          onClick={(e) => {
            if (Date.now() - lastTouchTapHandledAtRef.current < 450) {
              return;
            }
            handleVideoSurfaceTap(e.clientX, e.target as HTMLElement | null, e.currentTarget);
          }}
        >
          <AnimatePresence>
            {typingPip && (
              <motion.div
                key="pip-restore-hint"
                className="velaPipRestorePill"
                initial={{ opacity: 0, scale: 0.78 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.78 }}
                transition={{ duration: 0.2, delay: 0.14 }}
                aria-hidden="true"
              >
                <Maximize2 size={11} strokeWidth={2.4} />
              </motion.div>
            )}
          </AnimatePresence>
          <video
            ref={videoRef}
            className={`playerVideo fit-${fitMode}`}
            crossOrigin="anonymous"
            playsInline
            onPlay={() => {
              const v = videoRef.current;
              if (
                isPartyActive &&
                intendedPlayingRef.current === false &&
                Date.now() < applyingRemoteUntilRef.current
              ) {
                v?.pause();
                setPlaying(false);
                return;
              }
              setPlaying(true);
              setLoading(false);
              intendedPlayingRef.current = true;
              if (
                isPartyActive &&
                canControlParty &&
                Date.now() >= applyingRemoteUntilRef.current &&
                Date.now() >= suppressPlayPauseSyncUntilRef.current
              ) {
                sendPartySync('play', { playing: true, position: v?.currentTime || 0 });
              }
              bumpHud();
            }}
            onPause={() => {
              const v = videoRef.current;
              setPlaying(false);
              if (
                isPartyActive &&
                canControlParty &&
                !isUnloadingStreamRef.current &&
                v &&
                !v.ended &&
                Date.now() >= applyingRemoteUntilRef.current &&
                Date.now() >= suppressPlayPauseSyncUntilRef.current
              ) {
                intendedPlayingRef.current = false;
                sendPartySync('pause', { playing: false, position: v.currentTime || 0 });
              }
              bumpHud(true);
            }}
            onSeeked={() => {
              const v = videoRef.current;
              if (
                isPartyActive &&
                intendedPlayingRef.current === false &&
                v &&
                !v.paused
              ) {
                v.pause();
                setPlaying(false);
              }
              if (v?.paused) {
                setLoading(false);
              }
            }}
            onWaiting={() => setLoading(true)}
            onPlaying={() => setLoading(false)}
            onProgress={(e) => updateBuffered(e.currentTarget)}
            onTimeUpdate={(e) => {
              if (!scrubbing) setCurrentTime(e.currentTarget.currentTime);
              updateBuffered(e.currentTarget);
            }}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              if (pendingSyncRef.current) {
                applyRemotePlayback(pendingSyncRef.current);
              }
            }}
            onEnded={() => {
              if (autoNextEpisode && nextEpisode && canControlParty) {
                handleNextEpisode();
              } else {
                bumpHud(true);
              }
            }}
          />

          {/* Custom WebVTT Subtitle Overlay — cleanly lifted above HUD controls */}
          <AnimatePresence>
            {activeCueLines.length > 0 && (
              <motion.div
                key="vela-subs-overlay"
                className={`velaSubtitleLayer${isHudShown ? ' hudRaised' : ''}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                aria-live="off"
              >
                {activeCueLines.map((line, i) => (
                  <span key={i} className="velaSubtitleLine">
                    {line}
                  </span>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="velaChatBubbles" aria-live="polite">
            <AnimatePresence initial={false}>
              {!chatOpen &&
                floatingBubbles.map((b) => (
                  <motion.button
                    key={b.id}
                    type="button"
                    className="velaChatBubble"
                    style={{ '--bubble-accent': b.color } as React.CSSProperties}
                    initial={{ opacity: 0, x: 26, scale: 0.92 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: 22, scale: 0.94 }}
                    transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                    onClick={() => setChatOpen(true)}
                  >
                    <div className="velaBubbleHeader" style={{ color: b.color }}>
                      {b.avatar && (
                        <img
                          src={getCachedAvatarSrc(b.avatar)}
                          alt=""
                          className="velaBubbleAvatarImg"
                        />
                      )}
                      <span>{b.name}</span>
                    </div>
                    <div className="velaBubbleBody">{b.text}</div>
                  </motion.button>
                ))}
            </AnimatePresence>
          </div>

          <AnimatePresence>
            {loading && !errorMsg && (
              <motion.div
                key="player-buffer-ring"
                className="playerBufferRingOnly"
                initial={{ opacity: 0, scale: 0.88 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.88 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                aria-label="Caricamento"
              >
                <svg className="playerMinimalSpinner" viewBox="0 0 44 44" aria-hidden="true">
                  <circle className="playerRingTrackLight" cx="22" cy="22" r="18" />
                  <circle className="playerRingArcWhite" cx="22" cy="22" r="18" />
                </svg>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {playRipple && (
              <motion.div
                key={playRipple.id}
                className="velaPlayRipple"
                initial={{ opacity: 0, scale: 0.72 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.18 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                aria-hidden="true"
              >
                {playRipple.playing ? (
                  <PlaySolidIcon size={24} />
                ) : (
                  <Pause size={24} fill="currentColor" strokeWidth={1.6} />
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {partyNotice && (
              <motion.div
                key={partyNotice.id}
                className="playerPartyToast"
                initial={{ opacity: 0, y: -8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <span className="playerPartyToastText">{partyNotice.text}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {skipFeedback && (
              <motion.div
                key={`seek-${skipFeedback.dir}`}
                className={`velaSeekOverlay ${skipFeedback.dir === 'back' ? 'side-left' : 'side-right'}`}
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
                }}
                exit={{
                  opacity: 0,
                  transition: { duration: 0.36, ease: [0.4, 0, 0.2, 1] },
                }}
                aria-live="polite"
              >
                <div className="velaSeekHalo" aria-hidden="true" />
                <motion.div
                  className="velaSeekBadge"
                  initial={{ scale: 0.92 }}
                  animate={{
                    scale: 1,
                    transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
                  }}
                  exit={{
                    scale: 0.95,
                    transition: { duration: 0.36, ease: [0.4, 0, 0.2, 1] },
                  }}
                >
                  <div
                    className={`velaSeekChevrons ${skipFeedback.dir === 'back' ? 'isBack' : 'isForward'}`}
                    aria-hidden="true"
                  >
                    {skipFeedback.dir === 'back' ? (
                      <>
                        <ChevronLeft size={20} strokeWidth={2.6} />
                        <ChevronLeft size={20} strokeWidth={2.6} />
                        <ChevronLeft size={20} strokeWidth={2.6} />
                      </>
                    ) : (
                      <>
                        <ChevronRight size={20} strokeWidth={2.6} />
                        <ChevronRight size={20} strokeWidth={2.6} />
                        <ChevronRight size={20} strokeWidth={2.6} />
                      </>
                    )}
                  </div>
                  <span className="velaSeekNum">
                    {skipFeedback.dir === 'forward' ? `+${skipFeedback.total}s` : `-${skipFeedback.total}s`}
                  </span>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {errorMsg && (
              <motion.div
                key="player-error"
                className="playerLoader"
                style={{ padding: 24, textAlign: 'center' }}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
              >
                <p style={{ maxWidth: '42ch', fontSize: 14.5, lineHeight: 1.5, color: '#ff8a93' }}>{errorMsg}</p>
                <button type="button" className="btnGlass tapScaleBtn" onClick={handleClose}>
                  Torna indietro
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className={`playerHud${isHudShown ? '' : ' hidden'}`}>
            <div className="playerTopBar">
              <div className="playerBackWrap">
                <button
                  type="button"
                  className="sincroCtrlBtn playerBackBtn tapScaleBtn"
                  onClick={handleClose}
                  aria-label="Chiudi player"
                >
                  <ChevronLeft size={23} strokeWidth={2.2} className="iosBackChevron" />
                </button>
                <div className="playerTitleStack">
                  <div className="playerTitleRow">
                    <div
                      className={`playerTitleText${request?.type === 'movie' ? ' isMovie' : ''}`}
                    >
                      {request?.titleName}
                    </div>
                    {isOfflinePlayback && (
                      <span
                        className="playerOfflineBadge"
                        title="Riproduzione locale da dispositivo (0 banda video)"
                      >
                        Offline
                      </span>
                    )}
                  </div>
                  {request?.isTrailer ? (
                    <div className="playerSubText">Trailer</div>
                  ) : request?.episode ? (
                    <div className="playerSubText">
                      S{request.seasonNumber || 1}:E{request.episode.number}
                      {request.episode.name ? ` • ${request.episode.name}` : ''}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="playerTopRight">
                {!isPartyActive && !request?.isTrailer && onStartParty && (
                  lg.enabled ? (
                    <LiquidButton
                      shape="circle"
                      size="sm"
                      variant="regular"
                      theme="dark"
                      blur={Math.min(4, lg.blur)}
                      refractionHeight={10}
                      refractionAmount={Math.min(20, lg.refraction)}
                      surfaceColor={lg.controlSurface}
                      chromaticAberration={lg.chromatic ? 0.45 : 0}
                      className="lumaPlayerPartyGlassBtn"
                      onClick={(e) => {
                        e.stopPropagation();
                        videoRef.current?.pause();
                        setOpenMenu('none');
                        setPlayerPartyModalOpen(true);
                      }}
                      aria-label="Watch Party"
                      title="Watch Party"
                      icon={<Users size={16} strokeWidth={2.1} />}
                    />
                  ) : (
                    <button
                      type="button"
                      className="playerNextPill playerPartyIconPill tapScaleBtn"
                      onClick={(e) => {
                        e.stopPropagation();
                        videoRef.current?.pause();
                        setOpenMenu('none');
                        setPlayerPartyModalOpen(true);
                      }}
                      aria-label="Watch Party"
                      title="Watch Party"
                    >
                      <Users size={15} strokeWidth={2.15} />
                    </button>
                  )
                )}
                {nextEpisode && (
                  lg.enabled ? (
                    <LiquidButton
                      shape="capsule"
                      size="sm"
                      variant="regular"
                      theme="dark"
                      blur={Math.min(4, lg.blur)}
                      refractionHeight={10}
                      refractionAmount={Math.min(20, lg.refraction)}
                      surfaceColor={lg.controlSurface}
                      chromaticAberration={lg.chromatic ? 0.45 : 0}
                      className="lumaPlayerNextGlassBtn"
                      onClick={handleNextEpisode}
                      trailingIcon={<SkipForward size={14} strokeWidth={2.2} />}
                    >
                      <span>Ep. {nextEpisode.number}</span>
                    </LiquidButton>
                  ) : (
                    <button
                      type="button"
                      className="playerNextPill tapScaleBtn"
                      onClick={handleNextEpisode}
                    >
                      <span>Ep. {nextEpisode.number}</span>
                      <SkipForward size={14} strokeWidth={2.2} />
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="sincroBottomOverlay">
              <div className="velaPlayerDeck">
                <div className={`sincroProgressRow${scrubbing ? ' isScrubbing' : ''}`}>
                  <span className="velaTimeElapsed">{formatTime(clampedTime)}</span>

                  <div className="sincroRangeWrap">
                    <AnimatePresence>
                      {scrubbing && (
                        <motion.div
                          key="scrub-pill"
                          className="playerScrubTooltip"
                          style={{ left: `clamp(28px, ${progressPct}%, calc(100% - 28px))` }}
                          initial={{ opacity: 0, y: 4, scale: 0.94 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 4, scale: 0.94 }}
                          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                        >
                          {formatTime(clampedTime)}
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div className="velaRangeTrackVisual" aria-hidden="true">
                      <div
                        className="velaRangeBuffered"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="velaRangeFill"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <input
                      type="range"
                      className="playerRange"
                      min={0}
                      max={maxSec}
                      step={0.5}
                      value={clampedTime}
                      aria-label="Posizione video"
                      aria-valuetext={`${formatTime(clampedTime)} di ${formatTime(duration)}`}
                      style={
                        {
                          '--attr-min': 0,
                          '--attr-max': maxSec,
                          '--control-value': clampedTime,
                          '--slider-buffered': `${bufferedPct}%`,
                        } as React.CSSProperties
                      }
                      onPointerDown={() => {
                        if (!guardPartyControl()) return;
                        scrubbingRef.current = true;
                        scrubValueRef.current = null;
                        setScrubbing(true);
                        bumpHud(true);
                      }}
                      onPointerUp={(e) => {
                        if (scrubbingRef.current || scrubbing) {
                          scrubbingRef.current = false;
                          const finalPos = scrubValueRef.current ?? Number(e.currentTarget.value);
                          scrubValueRef.current = null;
                          setScrubbing(false);
                          const v = videoRef.current;
                          sendPartySync('seek', {
                            playing: Boolean(v && !v.paused && !v.ended),
                            position: finalPos,
                          });
                          bumpHud();
                        }
                      }}
                      onPointerCancel={(e) => {
                        const wasScrubbing = scrubbingRef.current || scrubbing;
                        scrubbingRef.current = false;
                        const finalPos = scrubValueRef.current;
                        scrubValueRef.current = null;
                        setScrubbing(false);
                        if (wasScrubbing && finalPos !== null) {
                          const v = videoRef.current;
                          sendPartySync('seek', {
                            playing: Boolean(v && !v.paused && !v.ended),
                            position: finalPos ?? Number(e.currentTarget.value),
                          });
                        }
                        bumpHud();
                      }}
                      onBlur={() => {
                        scrubbingRef.current = false;
                        scrubValueRef.current = null;
                        setScrubbing(false);
                      }}
                      onChange={(e) => {
                        if (!guardPartyControl()) return;
                        const t = Number(e.target.value);
                        const v = videoRef.current;
                        if (v) v.currentTime = t;
                        setCurrentTime(t);
                        if (scrubbingRef.current || scrubbing) {
                          scrubValueRef.current = t;
                        } else {
                          sendPartySync('seek', {
                            playing: Boolean(v && !v.paused && !v.ended),
                            position: t,
                          });
                        }
                        bumpHud(scrubbingRef.current || scrubbing);
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    className="sincroTimeCode"
                    onClick={() => {
                      setShowRemaining((v) => !v);
                      bumpHud();
                    }}
                    aria-label="Alterna durata totale o tempo rimanente"
                  >
                    {showRemaining && duration > 0
                      ? `-${formatTime(Math.max(0, duration - clampedTime))}`
                      : formatTime(duration)}
                  </button>
                </div>

                <div className="sincroCtrlRow">
                  <button
                    type="button"
                    className="sincroCtrlBtn"
                    onClick={() => skip(-skipSeconds)}
                    aria-label={`Indietro ${skipSeconds} secondi`}
                    title={`-${skipSeconds}s`}
                  >
                    <SkipBackRoundedIcon />
                  </button>

                  <button
                    type="button"
                    className="sincroCtrlBtn velaPlayPill"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pausa' : 'Riproduci'}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={playing ? 'pause-ic' : 'play-ic'}
                        initial={{ opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.65 }}
                        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        {playing ? (
                          <Pause size={17} fill="currentColor" strokeWidth={1.6} />
                        ) : (
                          <PlaySolidIcon size={17} />
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </button>

                  <button
                    type="button"
                    className="sincroCtrlBtn"
                    onClick={() => skip(skipSeconds)}
                    aria-label={`Avanti ${skipSeconds} secondi`}
                    title={`+${skipSeconds}s`}
                  >
                    <SkipForwardRoundedIcon />
                  </button>

                  <div className="sincroVolumeGroup">
                    <span className="velaCtrlDivider" aria-hidden="true" />
                    <button
                      type="button"
                      className="sincroCtrlBtn"
                      onClick={() => {
                        if (!videoRef.current) return;
                        const next = !muted;
                        videoRef.current.muted = next;
                        setMuted(next);
                        bumpHud();
                      }}
                      aria-label={muted ? 'Riattiva audio' : 'Muto'}
                    >
                      {muted || volume === 0 ? <VolumeX size={17.5} /> : <Volume2 size={17.5} />}
                    </button>
                    <input
                      type="range"
                      className="sincroVolumeSlider"
                      min={0}
                      max={1}
                      step={0.02}
                      value={muted ? 0 : volume}
                      aria-label="Volume"
                      style={
                        {
                          '--vol-pct': `${Math.round((muted ? 0 : volume) * 100)}%`,
                        } as React.CSSProperties
                      }
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setVolume(val);
                        if (videoRef.current) {
                          videoRef.current.volume = val;
                          videoRef.current.muted = val === 0;
                          setMuted(val === 0);
                        }
                        bumpHud();
                      }}
                    />
                  </div>

                  <div className="sincroCtrlSpacer" />

                  {subTracks.length > 0 && (
                    <button
                      type="button"
                      className={`sincroCtrlBtn${openMenu === 'subs' || activeSub !== -1 ? ' isTinted' : ''}`}
                      onClick={() => {
                        setOpenMenu((m) => (m === 'subs' ? 'none' : 'subs'));
                        bumpHud(true);
                      }}
                      aria-label="Sottotitoli"
                      title="Sottotitoli"
                    >
                      <Subtitles size={17.5} />
                    </button>
                  )}

                  <button
                    type="button"
                    className={`sincroCtrlBtn${
                      openMenu !== 'none' && openMenu !== 'subs' ? ' isTinted' : ''
                    }`}
                    onClick={() => {
                      setOpenMenu((m) =>
                        m !== 'none' && m !== 'subs'
                          ? 'none'
                          : qualityLevels.length > 0
                            ? 'quality'
                            : 'speed'
                      );
                      bumpHud(true);
                    }}
                    aria-label="Impostazioni player"
                    title="Impostazioni"
                  >
                    <Settings size={17.5} />
                  </button>

                  {partySession && (
                    <button
                      type="button"
                      className={`sincroCtrlBtn${chatOpen ? ' isTinted' : ''}`}
                      onClick={() => {
                        setChatOpen((v) => !v);
                        bumpHud();
                      }}
                      aria-label="Chat Watch Party"
                      title="Chat laterale"
                    >
                      <MessageSquare size={17.5} />
                      {unreadChat > 0 && !chatOpen && (
                        <span className="velaUnreadDot" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    className="sincroCtrlBtn"
                    onClick={toggleFullscreen}
                    aria-label={isFs ? 'Esci da schermo intero' : 'Schermo intero'}
                    title="Fullscreen"
                  >
                    {isFs ? <Minimize2 size={17.5} /> : <Maximize size={17.5} />}
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {openMenu !== 'none' && (
                  <motion.div
                    key="vela-settings-panel"
                    className="velaSettingsPanel"
                    role="dialog"
                    aria-label="Impostazioni video"
                    initial={{ opacity: 0, y: 12, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.96 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="velaSettingsHeader">
                      <div className="velaSettingsTabs" role="tablist">
                        {(
                          [
                            ...(qualityLevels.length > 0
                              ? [{ id: 'quality' as const, label: 'Qualità', icon: Signal }]
                              : []),
                            { id: 'speed' as const, label: 'Velocità', icon: Gauge },
                            ...(audioTracks.length > 0
                              ? [{ id: 'audio' as const, label: 'Audio', icon: Headphones }]
                              : []),
                            ...(subTracks.length > 0
                              ? [{ id: 'subs' as const, label: 'Sottotitoli', icon: Subtitles }]
                              : []),
                            { id: 'fit' as const, label: 'Schermo', icon: Monitor },
                          ] as Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }>
                        ).map((t) => {
                          const Icon = t.icon;
                          const isActive = openMenu === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              role="tab"
                              aria-selected={isActive}
                              aria-label={t.label}
                              title={t.label}
                              className={`velaSettingsTabBtn${isActive ? ' active' : ''}`}
                              onClick={() => handleSwitchSettingsTab(t.id)}
                            >
                              {isActive && (
                                <motion.span
                                  layoutId="velaSettingsTabPill"
                                  className="velaSettingsTabPill"
                                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                />
                              )}
                              <span className="velaSettingsTabIcon">
                                <Icon size={16} strokeWidth={2} />
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        className="velaSettingsCloseBtn"
                        onClick={() => {
                          setOpenMenu('none');
                          bumpHud();
                        }}
                        aria-label="Chiudi impostazioni"
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div className="velaSettingsSubhead">
                      <span className="velaSettingsSubTitle">
                        {openMenu === 'quality'
                          ? 'Qualità video'
                          : openMenu === 'speed'
                            ? 'Velocità'
                            : openMenu === 'audio'
                              ? 'Traccia audio'
                              : openMenu === 'subs'
                                ? 'Sottotitoli'
                                : 'Proporzioni'}
                      </span>
                      <span className="velaSettingsSubBadge">
                        {openMenu === 'quality'
                          ? qualityLabel
                          : openMenu === 'speed'
                            ? speedLabel
                            : openMenu === 'audio'
                              ? audioLabel
                              : openMenu === 'subs'
                                ? subLabel
                                : fitLabel}
                      </span>
                    </div>

                    <div
                      ref={settingsAnimRef}
                      className="velaSettingsBodyAnim"
                      style={{ position: 'relative' }}
                    >
                      <div ref={settingsBodyRef} className="velaSettingsBodyMeasure">
                        <AnimatePresence mode="popLayout" initial={false}>
                          {openMenu === 'quality' && (
                            <motion.div
                              key="tab-quality"
                              className="velaSettingsList"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18 }}
                            >
                              <button
                                type="button"
                                className={`velaSettingsRow${activeQuality === -1 ? ' active' : ''}`}
                                onClick={() => handleSetQuality(-1)}
                              >
                                <span>
                                  Auto {currentAutoHeight ? `(${currentAutoHeight}p)` : ''}
                                </span>
                                {activeQuality === -1 && <Check size={15} className="velaSettingsCheck" />}
                              </button>
                              {qualityLevels.map((q) => (
                                <button
                                  key={q.idx}
                                  type="button"
                                  className={`velaSettingsRow${activeQuality === q.idx ? ' active' : ''}`}
                                  onClick={() => handleSetQuality(q.idx)}
                                >
                                  <span>{q.label}</span>
                                  {activeQuality === q.idx && (
                                    <Check size={15} className="velaSettingsCheck" />
                                  )}
                                </button>
                              ))}
                            </motion.div>
                          )}

                          {openMenu === 'speed' && (
                            <motion.div
                              key="tab-speed"
                              className="velaSpeedGrid"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18 }}
                            >
                              {SPEED_OPTIONS.map((rate) => (
                                <button
                                  key={rate}
                                  type="button"
                                  className={`velaSpeedChip${playbackRate === rate ? ' active' : ''}`}
                                  onClick={() => handleSetSpeed(rate)}
                                >
                                  {rate === 1 ? '1×' : `${rate}×`}
                                </button>
                              ))}
                            </motion.div>
                          )}

                          {openMenu === 'audio' && (
                            <motion.div
                              key="tab-audio"
                              className="velaSettingsList"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18 }}
                            >
                              {audioTracks.map((t) => (
                                <button
                                  key={t.idx}
                                  type="button"
                                  className={`velaSettingsRow${activeAudio === t.idx ? ' active' : ''}`}
                                  onClick={() => handleSetAudio(t.idx)}
                                >
                                  <span>{t.label}</span>
                                  {activeAudio === t.idx && (
                                    <Check size={15} className="velaSettingsCheck" />
                                  )}
                                </button>
                              ))}
                            </motion.div>
                          )}

                          {openMenu === 'subs' && (
                            <motion.div
                              key="tab-subs"
                              className="velaSettingsList"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18 }}
                            >
                              <button
                                type="button"
                                className={`velaSettingsRow${activeSub === -1 ? ' active' : ''}`}
                                onClick={() => handleSetSub(-1)}
                              >
                                <span>Disattivati</span>
                                {activeSub === -1 && <Check size={15} className="velaSettingsCheck" />}
                              </button>
                              {subTracks.map((t) => (
                                <button
                                  key={t.idx}
                                  type="button"
                                  className={`velaSettingsRow${activeSub === t.idx ? ' active' : ''}`}
                                  onClick={() => handleSetSub(t.idx)}
                                >
                                  <span>{t.label}</span>
                                  {activeSub === t.idx && (
                                    <Check size={15} className="velaSettingsCheck" />
                                  )}
                                </button>
                              ))}
                            </motion.div>
                          )}

                          {openMenu === 'fit' && (
                            <motion.div
                              key="tab-fit"
                              className="velaSettingsList"
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.18 }}
                            >
                              {FIT_OPTIONS.map((opt) => (
                                <button
                                  key={opt.mode}
                                  type="button"
                                  className={`velaSettingsRow${fitMode === opt.mode ? ' active' : ''}`}
                                  onClick={() => handleSetFitMode(opt.mode)}
                                >
                                  <span className="velaSettingsRowPair">
                                    <span>{opt.label}</span>
                                    <span className="velaSettingsRowHint">{opt.hint}</span>
                                  </span>
                                  {fitMode === opt.mode && (
                                    <Check size={15} className="velaSettingsCheck" />
                                  )}
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {partySession && !chatOpen && (
                      <button
                        type="button"
                        className="velaSettingsPartyFooter"
                        onClick={() => {
                          setOpenMenu('none');
                          setChatOpen(true);
                          setRoomDrawerOpen(true);
                        }}
                      >
                        <Users size={14} />
                        <span>Apri chat Watch Party</span>
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {partySession && (
          <aside
            ref={sheetAsideRef}
            className={`partySideChat${chatOpen ? '' : ' closed'}${
              chatExpanded ? ' expanded' : ''
            }${sheetHeightPx !== null || isSheetDragging ? ' hasCustomHeight' : ''}${
              isSheetDragging ? ' isDragging' : ''
            }`}
            aria-label="Chat Watch Party"
            aria-hidden={!chatOpen}
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('.velaChatMsg, .velaReactPicker')) {
                setPickerMsgId(null);
                setTappedMsgId(null);
              }
            }}
          >
            <button
              type="button"
              className="partySheetHandle"
              onPointerDown={handleSheetPointerDown}
              onPointerMove={handleSheetPointerMove}
              onPointerUp={finishSheetDrag}
              onPointerCancel={finishSheetDrag}
              onClick={() => {
                if (suppressHandleClickRef.current) {
                  suppressHandleClickRef.current = false;
                  return;
                }
                handleToggleSheetExpand();
              }}
              aria-label={chatExpanded ? 'Riduci o trascina altezza chat' : 'Espandi o trascina altezza chat'}
            >
              <span className="partySheetHandleBar" />
            </button>

            <div className="partySideHeader">
              <div className="partySideTitle">Watch Party</div>

              <button
                type="button"
                className={`partyCodeCopyBtn tapScaleBtn${copiedInvite ? ' isCopied' : ''}`}
                onClick={handleCopyInvite}
                aria-label="Copia codice stanza"
                title="Copia codice stanza"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={copiedInvite ? 'copied' : 'copy'}
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.15 }}
                    style={{ display: 'inline-flex', alignItems: 'center' }}
                  >
                    {copiedInvite ? <Check size={11.5} /> : <Copy size={11.5} />}
                  </motion.span>
                </AnimatePresence>
                <span className="partyCodeCopyText">
                  {copiedInvite ? 'Copiato' : partySession.code}
                </span>
              </button>

              <button
                type="button"
                className={`partySideViewersBtn tapScaleBtn${roomDrawerOpen ? ' isOpen' : ''}`}
                onClick={() => setRoomDrawerOpen((v) => !v)}
                aria-expanded={roomDrawerOpen}
                aria-label="Partecipanti e opzioni stanza"
                title="Partecipanti e opzioni"
              >
                <Users size={12.5} />
                <span className="partySideMemberNum">{Math.max(1, memberList.length)}</span>
              </button>

              <button
                type="button"
                className="partySideExpandBtn"
                onClick={handleToggleSheetExpand}
                aria-label={chatExpanded ? 'Riduci chat' : 'Espandi chat'}
                title={chatExpanded ? 'Riduci chat' : 'Espandi chat'}
              >
                {chatExpanded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              </button>

              <button
                type="button"
                className="partySideCloseBtn"
                onClick={() => {
                  setRoomDrawerOpen(false);
                  setChatOpen(false);
                }}
                aria-label="Chiudi chat"
              >
                <X size={16} />
              </button>
            </div>

            {/* Smooth animated inline Room Details Drawer (members, share, host controls, leave) */}
            <AnimatePresence initial={false}>
              {roomDrawerOpen && (
                <motion.div
                  key="party-room-drawer"
                  className="partyInlineDrawer"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="partyInlineDrawerInner">
                    <div className="partyDrawerTopRow">
                      <span className="partyDrawerStatus">
                        {partyConnected ? 'Sincronizzato' : 'Riconnessione…'}
                      </span>
                      <div className="partyDrawerShareRow">
                        <button
                          type="button"
                          className="partyDrawerActionChip tapScaleBtn"
                          onClick={handleCopyInvite}
                        >
                          {copiedInvite ? <Check size={12.5} /> : <Copy size={12.5} />}
                          <span>{copiedInvite ? 'Copiato' : 'Copia codice'}</span>
                        </button>
                        <button
                          type="button"
                          className="partyDrawerActionChip partyDrawerIconBtn tapScaleBtn"
                          onClick={handleShareInvite}
                          aria-label="Condividi codice stanza"
                          title="Condividi codice stanza"
                        >
                          <Share2 size={13.5} />
                        </button>
                      </div>
                    </div>

                    <div className="partyDrawerMembers">
                      {memberList.map((m) => (
                        <div key={m.peerId} className="partyDrawerMemberRow">
                          <span
                            className="partyMemberAvatar"
                            style={{ backgroundColor: m.avatar ? 'transparent' : m.color }}
                            aria-hidden="true"
                          >
                            {m.avatar ? (
                              <img src={m.avatar} alt="" className="partyMemberAvatarImg" />
                            ) : (
                              (m.name || '?').slice(0, 1).toUpperCase()
                            )}
                          </span>
                          <span className="playerRoomMemberName">
                            {m.name}
                            {m.peerId === partySession.peerId ? ' (tu)' : ''}
                          </span>
                          {m.isHost && (
                            <span className="playerHostTag">
                              <Crown size={11} /> Host
                            </span>
                          )}
                        </div>
                      ))}
                    </div>

                    {friends.length > 0 && onInviteFriends && request && (
                      <div className="partyDrawerInviteBlock">
                        <span className="partyDrawerStatus">Invita amici</span>
                        <div className="partyFriendChipStrip">
                          {[...friends]
                            .sort((a, b) =>
                              Boolean(a.online) !== Boolean(b.online)
                                ? a.online
                                  ? -1
                                  : 1
                                : a.name.localeCompare(b.name)
                            )
                            .map((f) => {
                              const sent = Boolean(invitedFriendMap[f.userId]);
                              return (
                                <button
                                  key={f.userId}
                                  type="button"
                                  className={`partyFriendChip tapScaleBtn${sent ? ' isSelected' : ''}`}
                                  onClick={() => {
                                    if (sent) return;
                                    setInvitedFriendMap((prev) => ({ ...prev, [f.userId]: true }));
                                    Promise.resolve(
                                      onInviteFriends(
                                        [f.userId],
                                        partySession.code,
                                        toPartyMedia(request)
                                      )
                                    ).catch(() => {
                                      setInvitedFriendMap((prev) => {
                                        const next = { ...prev };
                                        delete next[f.userId];
                                        return next;
                                      });
                                    });
                                  }}
                                >
                                  <span
                                    className={`partyFriendDot${f.online ? ' isOnline' : ''}`}
                                    aria-hidden="true"
                                  />
                                  <span className="partyFriendChipName">{f.name}</span>
                                  {sent && <Check size={12} strokeWidth={2.5} />}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}

                    {isPartyHost && (
                      <button
                        type="button"
                        className="playerRoomToggleRow"
                        onClick={handleTogglePartyPermissions}
                      >
                        <span>Tutti controllano il video</span>
                        <span className={`playerMiniSwitch${partyAllowAll ? ' on' : ''}`}>
                          <span className="playerMiniSwitchKnob" />
                        </span>
                      </button>
                    )}

                    {onLeaveParty && (
                      <button
                        type="button"
                        className="playerRoomLeaveBtn tapScaleBtn"
                        onClick={() => {
                          setRoomDrawerOpen(false);
                          onLeaveParty();
                        }}
                      >
                        <LogOut size={14} />
                        <span>Esci dal Watch Party</span>
                      </button>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div
              ref={chatScrollRef}
              className="velaChatMessages"
              onScroll={(e) => {
                const el = e.currentTarget;
                isChatNearBottomRef.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight <= 96;
              }}
            >
              {renderedChatMessages}

              <AnimatePresence initial={false} custom={skipTypingExitPeerRef.current}>
                {typingPeers.length > 0 && (() => {
                  const activeTyping = typingPeers[0];
                  const lastChatMsg =
                    partyChat.length > 0 ? partyChat[partyChat.length - 1] : null;
                  const prevIsSameTyper = Boolean(
                    lastChatMsg &&
                      !lastChatMsg.system &&
                      lastChatMsg.peerId === activeTyping.peerId
                  );
                  const showTypingAvatar = partyShowAvatars;
                  const typingAvatar =
                    memberList.find((p) => p.peerId === activeTyping.peerId)?.avatar || '';

                  return (
                    <motion.div
                      key={`typing-${activeTyping.peerId}`}
                      className={`velaTypingRow${showTypingAvatar ? ' hasAvatar' : ''}${
                        prevIsSameTyper ? ' continued' : ''
                      }`}
                      variants={{
                        initial: { opacity: 0, y: 5, scale: 0.9 },
                        animate: { opacity: 1, y: 0, scale: 1 },
                        exit: (replacedPeerId: string | null) =>
                          replacedPeerId === activeTyping.peerId
                            ? { opacity: 0, transition: { duration: 0 } }
                            : {
                                opacity: 0,
                                scale: 0.88,
                                height: 0,
                                marginTop: 0,
                                transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] },
                              },
                      }}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                      style={{ transformOrigin: 'bottom left' }}
                    >
                      {showTypingAvatar && (
                        <div className="velaMsgAvatarSlot" aria-hidden="true">
                          <span
                            className="velaMsgAvatar"
                            style={{
                              backgroundColor: typingAvatar
                                ? 'transparent'
                                : activeTyping.color,
                            }}
                          >
                            {typingAvatar ? (
                              <img
                                src={typingAvatar}
                                alt={activeTyping.name}
                                className="velaMsgAvatarImg"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              (activeTyping.name || '?').slice(0, 1).toUpperCase()
                            )}
                          </span>
                        </div>
                      )}
                      <div
                        ref={typingBubbleRef}
                        className="velaTypingBubble"
                        aria-label={`${activeTyping.name} sta scrivendo`}
                        style={{ '--typing-dot-color': activeTyping.color } as React.CSSProperties}
                      >
                        <span className="velaTypingDots">
                          <span />
                          <span />
                          <span />
                        </span>
                      </div>
                    </motion.div>
                  );
                })()}
              </AnimatePresence>

              <div ref={chatEndRef} />
            </div>

            <AnimatePresence>
              {replyingTo && (
                <motion.div
                  key="reply-bar"
                  className="velaReplyBar"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                >
                  <div className="velaReplyBarContent">
                    <div className="velaReplyBarUser">
                      Rispondi a {replyingTo.name === partySession.peerName ? 'te stesso' : replyingTo.name}
                    </div>
                    <div className="velaReplyBarText">{replyingTo.text}</div>
                  </div>
                  <button
                    type="button"
                    className="velaReplyBarClose"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Annulla risposta"
                  >
                    <X size={14} />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <form
              ref={chatBarRef}
              className={`velaChatInputBar${CHRISTMAS_ENABLED ? ' hasChristmasSnow' : ''}`}
              onSubmit={handleSendChat}
            >
              {CHRISTMAS_ENABLED && (
                <WatchPartyChristmasSnow
                  active={chatOpen}
                  barRef={chatBarRef}
                  inputRef={chatInputRef}
                  sendBtnRef={chatSendBtnRef}
                  textLength={chatDraft.length}
                />
              )}
              <textarea
                ref={chatInputRef}
                className="velaChatTextarea"
                placeholder="Scrivi un messaggio…"
                rows={1}
                maxLength={320}
                value={chatDraft}
                onFocus={() => {
                  if (isFs && isMobileLandscape && videoPaneRef.current) {
                    pipFlipStartRef.current = videoPaneRef.current.getBoundingClientRect();
                  }
                  setChatInputFocused(true);
                }}
                onBlur={() => {
                  if (typingPip) {
                    pipExitGuardUntilRef.current = Date.now() + 650;
                    if (videoPaneRef.current) {
                      pipFlipStartRef.current = videoPaneRef.current.getBoundingClientRect();
                    }
                  }
                  setChatInputFocused(false);
                }}
                onChange={(e) => handleChatTextChange(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendChat();
                  }
                }}
              />
              <button
                ref={chatSendBtnRef}
                type="submit"
                className="velaSendBtn tapScaleBtn"
                disabled={!chatDraft.trim()}
                aria-label="Invia messaggio"
                onPointerDown={(e) => {
                  e.preventDefault();
                }}
              >
                <SendSolidIcon />
              </button>
            </form>
          </aside>
        )}
      </div>

      {onStartParty && (
        <WatchPartyModal
          open={playerPartyModalOpen}
          targetRequest={
            request
              ? {
                  ...request,
                  resumeAt: Math.floor(videoRef.current?.currentTime || request.resumeAt || 0),
                }
              : null
          }
          profileName={profileName}
          profileNameColor={profileNameColor}
          profileAvatar={profileAvatar}
          defaultAllowAllControls={partyDefaultAllowAll}
          friends={friends}
          onInviteFriends={onInviteFriends}
          onOpenProfileSettings={() => {
            setPlayerPartyModalOpen(false);
            isUnloadingStreamRef.current = true;
            persistCurrentProgress();
            try {
              screen.orientation?.unlock?.();
            } catch {
            }
            if (document.fullscreenElement) {
              document.exitFullscreen().catch(() => {});
            }
            onOpenProfileSettings?.();
          }}
          onClose={() => setPlayerPartyModalOpen(false)}
          onStartParty={(playback, session) => {
            setPlayerPartyModalOpen(false);
            onStartParty(playback, session);
          }}
        />
      )}
    </dialog>
  );
}
