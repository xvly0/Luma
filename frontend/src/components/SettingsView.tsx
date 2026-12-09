import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  Droplets,
  Link2,
  Loader2,
  Lock,
  Palette,
  Pipette,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  Trash2,
  Unlink,
  Upload,
  User,
  Users,
} from 'lucide-react';
import {
  ACCENT_COLORS,
  DEFAULT_SETTINGS,
  NAME_COLOR_PRESETS,
  THEMES,
  type AccentId,
  type AppSettings,
  type FullscreenOrientationId,
  type GlassProfileId,
  type StartTabId,
} from '../settings';
import { getRecentSearches } from '../storage';
import type { EpisodeProgressMap, MediaItem, WatchProgressItem } from '../types';
import type { UpdateStatus } from '../utils/updater';
import {
  clearCachedProfileAvatar,
  useCachedAvatarSrc,
  warmProfileAvatarCache,
} from '../utils/avatarCache';
import { APP_VERSION } from '../version';
import { AvatarPickerDrawer } from './AvatarPickerDrawer';
import { ExploreCustomIcon, HomeCustomIcon, LibraryCustomIcon, NewsGridIcon } from './Icons';
import {
  LiquidBottomTabs,
  LiquidButton,
  LiquidGlassSurface,
  LiquidSlider,
  LiquidToggle,
  type LiquidTabItem,
} from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';

export type SettingsSubRoute =
  | null
  | 'profile'
  | 'appearance'
  | 'glass'
  | 'playback'
  | 'party'
  | 'data';

interface SettingsViewProps {
  settings: AppSettings;
  myList: MediaItem[];
  continueList: WatchProgressItem[];
  favorites: MediaItem[];
  episodeProgress: EpisodeProgressMap;
  subRoute: SettingsSubRoute;
  updateStatus?: UpdateStatus | null;
  syncLinked?: boolean;
  syncPairedNonce?: number;
  onGenerateSyncCode?: () => Promise<{ code: string; formattedCode: string; expiresAt: number }>;
  onClaimSyncCode?: (code: string) => Promise<void>;
  onUnlinkSync?: () => void;
  onCheckUpdates?: () => void;
  onOpenUpdateModal?: () => void;
  onOpenSubRoute: (route: Exclude<SettingsSubRoute, null>) => void;
  onBack: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearHistory: () => void;
  onClearSearches: () => void;
  onImportBackup: (data: {
    myList?: MediaItem[];
    continueList?: WatchProgressItem[];
    favorites?: MediaItem[];
    episodeProgress?: EpisodeProgressMap;
    settings?: Partial<AppSettings>;
  }) => void;
}

const SKIP_VALUES: (5 | 10 | 15 | 30)[] = [5, 10, 15, 30];

const START_TAB_OPTIONS: Array<{ id: StartTabId; label: string }> = [
  { id: 'home', label: 'Home' },
  { id: 'news', label: 'Novità' },
  { id: 'explore', label: 'Esplora' },
  { id: 'library', label: 'Libreria' },
];

const ORIENTATION_OPTIONS: Array<{ id: FullscreenOrientationId; label: string }> = [
  { id: 'left', label: 'Sinistra' },
  { id: 'right', label: 'Destra' },
  { id: 'sensor', label: 'Sensore' },
];

const ROUTE_TITLES: Record<Exclude<SettingsSubRoute, null>, string> = {
  profile: 'Profilo',
  appearance: 'Aspetto & Tema',
  glass: 'LiquidGlass',
  playback: 'Riproduzione',
  party: 'Watch Party',
  data: 'Dati & Backup',
};

const GLASS_PROFILE_OPTIONS: Array<{ id: GlassProfileId; label: string }> = [
  { id: 'light', label: 'Leggero' },
  { id: 'balanced', label: 'Bilanciato' },
  { id: 'vivid', label: 'Intenso' },
];

const SETTINGS_TILES: Array<{
  id: Exclude<SettingsSubRoute, null | 'profile' | 'glass'>;
  title: string;
  desc: string;
  color: string;
  icon: 'palette' | 'play' | 'party' | 'data';
}> = [
  {
    id: 'appearance',
    title: 'Aspetto',
    desc: 'Temi, accenti e avvio',
    color: '#a78bfa',
    icon: 'palette',
  },
  {
    id: 'playback',
    title: 'Riproduzione',
    desc: 'Player, salto e rotazione',
    color: '#fb7185',
    icon: 'play',
  },
  {
    id: 'party',
    title: 'Watch Party',
    desc: 'Chat, bolle e permessi',
    color: '#38bdf8',
    icon: 'party',
  },
  {
    id: 'data',
    title: 'Dati & Backup',
    desc: 'Archivio locale e JSON',
    color: '#34d399',
    icon: 'data',
  },
];

function formatKb(bytes: number): string {
  const kb = Math.max(0.1, bytes / 1024);
  return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`;
}

function byteSize(value: unknown): number {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return 0;
  }
}

export function SettingsView({
  settings,
  myList,
  continueList,
  favorites,
  episodeProgress,
  subRoute,
  updateStatus = null,
  syncLinked = false,
  syncPairedNonce = 0,
  onGenerateSyncCode,
  onClaimSyncCode,
  onUnlinkSync,
  onCheckUpdates,
  onOpenUpdateModal,
  onOpenSubRoute,
  onBack,
  onUpdateSettings,
  onClearHistory,
  onClearSearches,
  onImportBackup,
}: SettingsViewProps) {
  const lg = useMobileLiquidGlass();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const prevUpdateStateRef = useRef<string | null>(null);
  const [avatarDrawerOpen, setAvatarDrawerOpen] = useState(false);
  const [recentCount, setRecentCount] = useState(() => getRecentSearches().length);
  const [toast, setToast] = useState('');
  const [nameColorOpen, setNameColorOpen] = useState(false);
  const [pairCodeData, setPairCodeData] = useState<{ formattedCode: string; expiresAt: number } | null>(null);
  const [pairCountdownSec, setPairCountdownSec] = useState(0);
  const [pairBusy, setPairBusy] = useState(false);
  const [claimInput, setClaimInput] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [glassPreviewTab, setGlassPreviewTab] = useState('home');
  const [confirmAction, setConfirmAction] = useState<null | 'searches' | 'history' | 'unlink'>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const lastPairedNonceRef = useRef(syncPairedNonce);

  const armConfirm = (kind: 'searches' | 'history' | 'unlink') => {
    if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    setConfirmAction(kind);
    confirmTimerRef.current = window.setTimeout(() => {
      confirmTimerRef.current = null;
      setConfirmAction(null);
    }, 4000);
  };

  const clearConfirm = () => {
    if (confirmTimerRef.current) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmAction(null);
  };

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);
  const cachedProfileAvatar = useCachedAvatarSrc(settings.profileAvatar);
  const matchedNamePreset = NAME_COLOR_PRESETS.find((c) => c.id === settings.profileNameColor);
  const isCustomNameColor = Boolean(settings.profileNameColor && !matchedNamePreset);
  const activeColorLabel = matchedNamePreset
    ? matchedNamePreset.label
    : settings.profileNameColor
      ? settings.profileNameColor.toUpperCase()
      : 'Casuale';

  useEffect(() => {
    const cur = updateStatus?.state ?? null;
    const prev = prevUpdateStateRef.current;
    prevUpdateStateRef.current = cur;
    if (prev === 'checking' && updateStatus?.manual) {
      if (cur === 'up_to_date') {
        const ver = updateStatus.installedVersion || APP_VERSION;
        showToast(`App già aggiornata (v${ver})`);
      } else if (cur === 'failed') {
        showToast(updateStatus.reason || 'Impossibile verificare aggiornamenti');
      }
    }
  }, [updateStatus?.state, updateStatus?.manual, updateStatus?.installedVersion, updateStatus?.reason]);

  useEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    clearConfirm();
    if (subRoute !== 'profile') {
      setNameColorOpen(false);
      setSyncError('');
    }
  }, [subRoute]);

  useEffect(() => {
    if (syncPairedNonce === lastPairedNonceRef.current) return;
    lastPairedNonceRef.current = syncPairedNonce;
    setPairCodeData((cur) => {
      if (cur) {
        showToast('Nuovo dispositivo collegato');
        return null;
      }
      return cur;
    });
  }, [syncPairedNonce]);

  useEffect(() => {
    if (!pairCodeData) {
      setPairCountdownSec(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((pairCodeData.expiresAt - Date.now()) / 1000));
      setPairCountdownSec(left);
      if (left <= 0) {
        setPairCodeData(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [pairCodeData]);

  const handleGenerateCodeClick = async () => {
    if (!onGenerateSyncCode || pairBusy) return;
    setSyncError('');
    setPairBusy(true);
    try {
      const res = await onGenerateSyncCode();
      setPairCodeData({ formattedCode: res.formattedCode, expiresAt: res.expiresAt });
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : 'Errore nella generazione del codice');
    } finally {
      setPairBusy(false);
    }
  };

  const handleCopySyncCode = async () => {
    if (!pairCodeData) return;
    try {
      await navigator.clipboard.writeText(pairCodeData.formattedCode);
      showToast('Codice copiato');
    } catch {
      showToast(pairCodeData.formattedCode);
    }
  };

  const handleClaimCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onClaimSyncCode || claimBusy) return;
    const cleaned = claimInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length !== 6) {
      setSyncError('Inserisci un codice di 6 caratteri (es. K7M-4QP)');
      return;
    }
    setSyncError('');
    setClaimBusy(true);
    try {
      await onClaimSyncCode(cleaned);
      setClaimInput('');
      setPairCodeData(null);
      showToast('Dispositivo collegato e sincronizzato');
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : 'Codice non valido o scaduto');
    } finally {
      setClaimBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (avatarDrawerOpen) return;
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, avatarDrawerOpen]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2400);
  };

  const handleExport = () => {
    const payload = {
      app: 'Luma',
      exportedAt: new Date().toISOString(),
      settings,
      myList,
      continueList,
      favorites,
      episodeProgress,
    };
    const jsonText = JSON.stringify(payload, null, 2);
    const filename = `luma-backup-${new Date().toISOString().slice(0, 10)}.json`;

    const bridge = (
      window as unknown as {
        VelaAndroid?: { saveBackupJson?: (name: string, content: string) => boolean };
      }
    ).VelaAndroid;
    if (bridge && typeof bridge.saveBackupJson === 'function') {
      try {
        const saved = bridge.saveBackupJson(filename, jsonText);
        showToast(saved ? 'Backup salvato in Download' : 'Impossibile salvare il backup');
        return;
      } catch {
      }
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup esportato');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        onImportBackup({
          myList: Array.isArray(parsed.myList) ? parsed.myList : undefined,
          continueList: Array.isArray(parsed.continueList) ? parsed.continueList : undefined,
          favorites: Array.isArray(parsed.favorites) ? parsed.favorites : undefined,
          episodeProgress:
            parsed.episodeProgress && typeof parsed.episodeProgress === 'object'
              ? parsed.episodeProgress
              : undefined,
          settings:
            parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : undefined,
        });
        showToast('Backup ripristinato con successo');
      } catch {
        showToast('File di backup non valido');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const isAppearanceModified =
    settings.theme !== DEFAULT_SETTINGS.theme ||
    settings.accent !== DEFAULT_SETTINGS.accent ||
    settings.showRatings !== DEFAULT_SETTINGS.showRatings ||
    settings.mobileGridCols !== DEFAULT_SETTINGS.mobileGridCols ||
    settings.heroAutoplay !== DEFAULT_SETTINGS.heroAutoplay ||
    settings.reducedMotion !== DEFAULT_SETTINGS.reducedMotion ||
    settings.startTab !== DEFAULT_SETTINGS.startTab;

  const isGlassModified =
    settings.liquidGlassMobile !== DEFAULT_SETTINGS.liquidGlassMobile ||
    settings.glassProfile !== DEFAULT_SETTINGS.glassProfile ||
    settings.glassRefraction !== DEFAULT_SETTINGS.glassRefraction ||
    settings.glassBlur !== DEFAULT_SETTINGS.glassBlur ||
    settings.glassSurfaceOpacity !== DEFAULT_SETTINGS.glassSurfaceOpacity ||
    settings.glassChromatic !== DEFAULT_SETTINGS.glassChromatic;

  const isPlaybackModified =
    settings.trailerPreview !== DEFAULT_SETTINGS.trailerPreview ||
    settings.autoNextEpisode !== DEFAULT_SETTINGS.autoNextEpisode ||
    settings.skipSeconds !== DEFAULT_SETTINGS.skipSeconds ||
    settings.saveWatchHistory !== DEFAULT_SETTINGS.saveWatchHistory ||
    settings.fullscreenOrientation !== DEFAULT_SETTINGS.fullscreenOrientation;

  const isPartyModified =
    settings.partyFloatingBubbles !== DEFAULT_SETTINGS.partyFloatingBubbles ||
    settings.partyAutoOpenChat !== DEFAULT_SETTINGS.partyAutoOpenChat ||
    settings.partyDefaultAllowAll !== DEFAULT_SETTINGS.partyDefaultAllowAll ||
    settings.partySwipeHaptics !== DEFAULT_SETTINGS.partySwipeHaptics ||
    settings.partyShowAvatars !== DEFAULT_SETTINGS.partyShowAvatars;

  const handleResetAppearance = () => {
    onUpdateSettings({
      theme: DEFAULT_SETTINGS.theme,
      accent: DEFAULT_SETTINGS.accent,
      showRatings: DEFAULT_SETTINGS.showRatings,
      mobileGridCols: DEFAULT_SETTINGS.mobileGridCols,
      heroAutoplay: DEFAULT_SETTINGS.heroAutoplay,
      reducedMotion: DEFAULT_SETTINGS.reducedMotion,
      startTab: DEFAULT_SETTINGS.startTab,
    });
    showToast('Aspetto ripristinato');
  };

  const handleResetGlass = () => {
    onUpdateSettings({
      liquidGlassMobile: DEFAULT_SETTINGS.liquidGlassMobile,
      glassProfile: DEFAULT_SETTINGS.glassProfile,
      glassRefraction: DEFAULT_SETTINGS.glassRefraction,
      glassBlur: DEFAULT_SETTINGS.glassBlur,
      glassSurfaceOpacity: DEFAULT_SETTINGS.glassSurfaceOpacity,
      glassChromatic: DEFAULT_SETTINGS.glassChromatic,
    });
    showToast('LiquidGlass ripristinato');
  };

  const handleSelectGlassProfile = (profile: GlassProfileId) => {
    if (profile === 'light') {
      onUpdateSettings({
        glassProfile: 'light',
        glassBlur: 0.5,
        glassRefraction: 12,
        glassSurfaceOpacity: 0.08,
        glassChromatic: false,
      });
    } else if (profile === 'balanced') {
      onUpdateSettings({
        glassProfile: 'balanced',
        glassBlur: 1.5,
        glassRefraction: 24,
        glassSurfaceOpacity: 0.12,
        glassChromatic: true,
      });
    } else {
      onUpdateSettings({
        glassProfile: 'vivid',
        glassBlur: 4,
        glassRefraction: 36,
        glassSurfaceOpacity: 0.16,
        glassChromatic: true,
      });
    }
  };

  const handleResetPlayback = () => {
    onUpdateSettings({
      trailerPreview: DEFAULT_SETTINGS.trailerPreview,
      autoNextEpisode: DEFAULT_SETTINGS.autoNextEpisode,
      skipSeconds: DEFAULT_SETTINGS.skipSeconds,
      saveWatchHistory: DEFAULT_SETTINGS.saveWatchHistory,
      fullscreenOrientation: DEFAULT_SETTINGS.fullscreenOrientation,
    });
    showToast('Riproduzione ripristinata');
  };

  const handleResetParty = () => {
    onUpdateSettings({
      partyFloatingBubbles: DEFAULT_SETTINGS.partyFloatingBubbles,
      partyAutoOpenChat: DEFAULT_SETTINGS.partyAutoOpenChat,
      partyDefaultAllowAll: DEFAULT_SETTINGS.partyDefaultAllowAll,
      partySwipeHaptics: DEFAULT_SETTINGS.partySwipeHaptics,
      partyShowAvatars: DEFAULT_SETTINGS.partyShowAvatars,
    });
    showToast('Watch Party ripristinato');
  };

  const storageStats = useMemo(() => {
    const bList = byteSize(myList);
    const bHist = byteSize(continueList) + byteSize(episodeProgress);
    const bFav = byteSize(favorites);
    const bPref = byteSize(settings) + byteSize(getRecentSearches());
    const total = Math.max(1, bList + bHist + bFav + bPref);
    const epCount = Object.keys(episodeProgress).length;
    const histCount = continueList.length + epCount;
    return {
      total,
      segments: [
        {
          id: 'list',
          color: '#38bdf8',
          label: 'La mia lista',
          detail: `${myList.length} ${myList.length === 1 ? 'titolo' : 'titoli'} · ${formatKb(bList)}`,
          pct: Math.max(bList > 2 ? 6 : 2, (bList / total) * 100),
        },
        {
          id: 'history',
          color: '#a78bfa',
          label: 'Cronologia & episodi',
          detail: `${histCount} ${histCount === 1 ? 'voce' : 'voci'} · ${formatKb(bHist)}`,
          pct: Math.max(bHist > 4 ? 6 : 2, (bHist / total) * 100),
        },
        {
          id: 'favorites',
          color: '#fb7185',
          label: 'Preferiti',
          detail: `${favorites.length} ${favorites.length === 1 ? 'titolo' : 'titoli'} · ${formatKb(bFav)}`,
          pct: Math.max(bFav > 2 ? 6 : 2, (bFav / total) * 100),
        },
        {
          id: 'prefs',
          color: '#34d399',
          label: 'Ricerche & preferenze',
          detail: `${recentCount} ${recentCount === 1 ? 'ricerca' : 'ricerche'} · ${formatKb(bPref)}`,
          pct: Math.max(6, (bPref / total) * 100),
        },
      ],
    };
  }, [myList, continueList, episodeProgress, favorites, settings, recentCount]);

  const themeSegIdx = Math.max(
    0,
    THEMES.findIndex((t) => t.id === settings.theme)
  );
  const gridSegIdx = settings.mobileGridCols === 2 ? 0 : 1;
  const startTabSegIdx = Math.max(
    0,
    START_TAB_OPTIONS.findIndex((t) => t.id === settings.startTab)
  );
  const skipSegIdx = Math.max(0, SKIP_VALUES.indexOf(settings.skipSeconds));
  const oriSegIdx = Math.max(
    0,
    ORIENTATION_OPTIONS.findIndex((o) => o.id === settings.fullscreenOrientation)
  );
  const glassProfileSegIdx = Math.max(
    0,
    GLASS_PROFILE_OPTIONS.findIndex((o) => o.id === settings.glassProfile)
  );
  const displayName = settings.profileName.trim() || 'Ospite';
  const nameInitial = displayName.slice(0, 1).toUpperCase();

  const renderTileIcon = (ic: 'palette' | 'play' | 'party' | 'data') => {
    if (ic === 'palette') return <Palette size={20} strokeWidth={2} />;
    if (ic === 'play') return <PlayCircle size={20} strokeWidth={2} />;
    if (ic === 'party') return <Users size={20} strokeWidth={2} />;
    return <Database size={20} strokeWidth={2} />;
  };

  const toggleActiveColor = lg.accentId === 'white' ? '#30D158' : lg.accentHex;
  const renderSwitch = (checked: boolean, onToggle: (next: boolean) => void, ariaLabel: string) => {
    if (lg.enabled) {
      return (
        <LiquidToggle
          checked={checked}
          onChange={onToggle}
          theme="dark"
          activeColor={toggleActiveColor}
          ariaLabel={ariaLabel}
          className="lumaLiquidToggle"
        />
      );
    }
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        className={`toggleSwitch${checked ? ' on' : ''}`}
        onClick={() => onToggle(!checked)}
      >
        <span className="toggleThumb" />
      </button>
    );
  };

  const sectionResetLabel =
    subRoute === 'appearance' && isAppearanceModified
      ? 'Ripristina Aspetto'
      : subRoute === 'glass' && isGlassModified
        ? 'Ripristina LiquidGlass'
        : subRoute === 'playback' && isPlaybackModified
          ? 'Ripristina Riproduzione'
          : subRoute === 'party' && isPartyModified
            ? 'Ripristina Watch Party'
            : null;

  const glassPreviewItems = useMemo<LiquidTabItem[]>(
    () => [
      { id: 'home', label: 'Home', icon: <HomeCustomIcon active={glassPreviewTab === 'home'} size={20} /> },
      { id: 'news', label: 'Novità', icon: <NewsGridIcon active={glassPreviewTab === 'news'} size={19} /> },
      { id: 'explore', label: 'Esplora', icon: <ExploreCustomIcon active={glassPreviewTab === 'explore'} size={20} /> },
      { id: 'library', label: 'Libreria', icon: <LibraryCustomIcon active={glassPreviewTab === 'library'} size={19} /> },
    ],
    [glassPreviewTab]
  );

  return (
    <motion.div
      className="detailPageOverlay slidePushPage"
      role="region"
      aria-label="Impostazioni"
      initial={{ x: '100%' }}
      animate={{ x: '0%' }}
      exit={{ x: '100%' }}
      transition={{ duration: 0.44, ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.div
        className="slidePushEdgeShadow"
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.24, ease: 'easeOut' } }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      />

      <header className="detailTopBar scrolled">
        {lg.enabled ? (
          <LiquidButton
            shape="circle"
            size="sm"
            variant="regular"
            theme="dark"
            blur={lg.blur}
            refractionHeight={10}
            refractionAmount={Math.min(22, lg.refraction)}
            surfaceColor={lg.controlSurface}
            chromaticAberration={lg.chromatic ? 0.45 : 0}
            className="lumaDetailBarGlassBtn"
            onClick={onBack}
            aria-label={subRoute ? 'Torna a Impostazioni' : 'Chiudi impostazioni'}
            icon={<ChevronLeft size={23} strokeWidth={2.2} className="iosBackChevron" />}
          />
        ) : (
          <button
            type="button"
            className="detailBarBtn tapScaleBtn"
            onClick={onBack}
            aria-label={subRoute ? 'Torna a Impostazioni' : 'Chiudi impostazioni'}
          >
            <ChevronLeft size={23} strokeWidth={2.2} className="iosBackChevron" />
          </button>
        )}

        <span className="detailBarTitle" style={{ opacity: 1 }}>
          {subRoute ? ROUTE_TITLES[subRoute] : 'Impostazioni'}
        </span>

        {sectionResetLabel ? (
          lg.enabled ? (
            <LiquidButton
              shape="circle"
              size="sm"
              variant="regular"
              theme="dark"
              blur={lg.blur}
              refractionHeight={10}
              refractionAmount={Math.min(22, lg.refraction)}
              surfaceColor={lg.controlSurface}
              chromaticAberration={lg.chromatic ? 0.45 : 0}
              className="lumaDetailBarGlassBtn"
              aria-label={sectionResetLabel}
              title={sectionResetLabel}
              onClick={() => {
                if (subRoute === 'appearance') handleResetAppearance();
                else if (subRoute === 'glass') handleResetGlass();
                else if (subRoute === 'playback') handleResetPlayback();
                else if (subRoute === 'party') handleResetParty();
              }}
              icon={<RotateCcw size={17} />}
            />
          ) : (
            <button
              type="button"
              className="detailBarBtn tapScaleBtn"
              aria-label={sectionResetLabel}
              title={sectionResetLabel}
              onClick={() => {
                if (subRoute === 'appearance') handleResetAppearance();
                else if (subRoute === 'glass') handleResetGlass();
                else if (subRoute === 'playback') handleResetPlayback();
                else if (subRoute === 'party') handleResetParty();
              }}
            >
              <RotateCcw size={17} />
            </button>
          )
        ) : (
          <span style={{ width: 42, flexShrink: 0 }} />
        )}
      </header>

      <div ref={scrollerRef} className="detailScroller">
        <div className="viewShell settingsShell settingsPageInner">
          <div className="settingsRouteStage">
          <AnimatePresence mode="popLayout" initial={false}>
            {subRoute === null && (
              <motion.div
                key="settings-hub"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: -14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -14, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsEyebrow">Profilo</div>
                <button
                  type="button"
                  className="settingsProfileBanner tapScaleBtn"
                  onClick={() => onOpenSubRoute('profile')}
                >
                  <span className={`settingsProfileAvatar${settings.profileAvatar ? ' hasImg' : ''}`}>
                    {settings.profileAvatar ? (
                      <img
                        src={cachedProfileAvatar}
                        alt={displayName}
                        className="settingsProfileAvatarImg"
                        loading="eager"
                        decoding="sync"
                      />
                    ) : (
                      <span className="settingsProfileAvatarFallback">
                        {settings.profileName.trim() ? nameInitial : <User size={22} />}
                      </span>
                    )}
                  </span>
                  <span className="settingsProfileCopy">
                    <span className="settingsProfileName">{displayName}</span>
                    <span className="settingsProfileSub">
                      {settings.profileAvatar
                        ? 'Nome e avatar Watch Party'
                        : 'Scegli nome e foto profilo'}
                    </span>
                  </span>
                  <ChevronRight size={18} className="settingsTileChev" aria-hidden="true" />
                </button>

                <div className="settingsEyebrow" style={{ marginTop: 6 }}>
                  Categorie
                </div>
                <div className="settingsTileGrid">
                  {SETTINGS_TILES.map((tile) => (
                    <button
                      key={tile.id}
                      type="button"
                      className="settingsHubTile tapScaleBtn"
                      onClick={() => onOpenSubRoute(tile.id)}
                    >
                      <div className="settingsHubTileTop">
                        <span
                          className="settingsHubIconCircle"
                          style={{
                            color: tile.color,
                            background: `${tile.color}22`,
                          }}
                          aria-hidden="true"
                        >
                          {renderTileIcon(tile.icon)}
                        </span>
                        <ChevronRight size={16} className="settingsTileChev" aria-hidden="true" />
                      </div>
                      <div className="settingsHubTileCopy">
                        <span className="settingsHubTileTitle">{tile.title}</span>
                        <span className="settingsHubTileDesc">{tile.desc}</span>
                      </div>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="settingsProfileBanner settingsGlassHubBanner tapScaleBtn"
                  onClick={() => onOpenSubRoute('glass')}
                >
                  <span
                    className="settingsHubIconCircle"
                    style={{ color: '#a78bfa', background: 'rgba(167, 139, 250, 0.18)' }}
                    aria-hidden="true"
                  >
                    <Droplets size={20} strokeWidth={2} />
                  </span>
                  <span className="settingsProfileCopy">
                    <span className="settingsProfileName">LiquidGlass</span>
                    <span className="settingsProfileSub">
                      {settings.liquidGlassMobile
                        ? `Attivo · ${
                            GLASS_PROFILE_OPTIONS.find((p) => p.id === settings.glassProfile)
                              ?.label || 'Bilanciato'
                          } · ${Math.round(settings.glassRefraction)}px`
                        : 'Rifrazione, sfocatura e opacità vetro'}
                    </span>
                  </span>
                  <ChevronRight size={18} className="settingsTileChev" aria-hidden="true" />
                </button>

                <div className="settingsEyebrow" style={{ marginTop: 8 }}>
                  Controlli rapidi
                </div>
                <div className="settingsCard">
                  <div className="settingsCardBlock">
                    <div className="settingsBlockLabel">Tema rapido</div>
                    <div
                      className="filterPills gpuSegmented settingsFullSegmented"
                      role="tablist"
                      aria-label="Tema rapido"
                      style={{ '--seg-idx': themeSegIdx, '--seg-count': THEMES.length } as React.CSSProperties}
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {THEMES.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          role="tab"
                          aria-selected={settings.theme === t.id}
                          className={`filterPillBtn${settings.theme === t.id ? ' active' : ''}`}
                          onClick={() => onUpdateSettings({ theme: t.id })}
                        >
                          <span>{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Liquid Glass</div>
                      <div className="settingsRowDesc">
                        Vetro ottico rifrattivo iOS 26 su navbar, pulsanti e modali
                      </div>
                    </div>
                    {renderSwitch(
                      settings.liquidGlassMobile,
                      (next) => {
                        onUpdateSettings({ liquidGlassMobile: next });
                        showToast(next ? 'Liquid Glass attivo' : 'Vetro classico attivo');
                      },
                      'Attiva Liquid Glass'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Anteprima trailer automatica</div>
                      <div className="settingsRowDesc">
                        Avvia il trailer muto nella scheda dopo 4s
                      </div>
                    </div>
                    {renderSwitch(
                      settings.trailerPreview,
                      (next) => onUpdateSettings({ trailerPreview: next }),
                      'Anteprima trailer automatica'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Prossimo episodio automatico</div>
                      <div className="settingsRowDesc">
                        Passa subito all’episodio successivo al termine
                      </div>
                    </div>
                    {renderSwitch(
                      settings.autoNextEpisode,
                      (next) => onUpdateSettings({ autoNextEpisode: next }),
                      'Prossimo episodio automatico'
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {subRoute === 'profile' && (
              <motion.div
                key="settings-sub-profile"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsCard profileEditorCard">
                  <div className="profileAvatarStage">
                    <button
                      type="button"
                      className={`profileAvatarHeroBtn tapScaleBtn${settings.profileAvatar ? ' hasImg' : ''}`}
                      onClick={() => setAvatarDrawerOpen(true)}
                      aria-label="Scegli foto profilo"
                    >
                      {settings.profileAvatar ? (
                        <img
                          src={cachedProfileAvatar}
                          alt={displayName}
                          className="profileAvatarHeroImg"
                          loading="eager"
                          decoding="sync"
                        />
                      ) : (
                        <span className="profileAvatarHeroFallback">
                          {settings.profileName.trim() ? nameInitial : <User size={36} />}
                        </span>
                      )}
                      <span className="profileAvatarEditBadge" aria-hidden="true">
                        <Camera size={14} strokeWidth={2.2} />
                      </span>
                    </button>

                    <div className="profileAvatarActions">
                      <button
                        type="button"
                        className="profilePickBtn tapScaleBtn"
                        onClick={() => setAvatarDrawerOpen(true)}
                      >
                        {settings.profileAvatar ? 'Cambia foto profilo' : 'Scegli foto profilo'}
                      </button>
                      {settings.profileAvatar && (
                        <button
                          type="button"
                          className="profileRemoveTextBtn"
                          onClick={() => {
                            clearCachedProfileAvatar();
                            onUpdateSettings({ profileAvatar: '' });
                            showToast('Foto profilo rimossa');
                          }}
                        >
                          Rimuovi
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="profileFieldBlock">
                    <label htmlFor="vela-profile-name" className="profileFieldLabel">
                      Il tuo nome
                    </label>
                    <div className="profileNameInputWrap">
                      <input
                        id="vela-profile-name"
                        type="text"
                        className="partyInput profileNameInput"
                        placeholder="Es. Giulia"
                        maxLength={22}
                        value={settings.profileName}
                        style={
                          settings.profileNameColor
                            ? { color: settings.profileNameColor }
                            : undefined
                        }
                        onChange={(e) => onUpdateSettings({ profileName: e.target.value })}
                      />
                      <button
                        type="button"
                        className={`profileNameColorTrigger tapScaleBtn${
                          nameColorOpen ? ' open' : ''
                        }${!settings.profileNameColor ? ' isRandom' : ''}`}
                        aria-label="Scegli colore del nome"
                        aria-expanded={nameColorOpen}
                        title={`Colore nome: ${activeColorLabel}`}
                        onClick={() => setNameColorOpen((v) => !v)}
                      >
                        <span
                          className={`profileNameColorOrb${
                            !settings.profileNameColor ? ' isRandom' : ''
                          }`}
                          style={
                            settings.profileNameColor
                              ? { backgroundColor: settings.profileNameColor }
                              : undefined
                          }
                        >
                          {!settings.profileNameColor && (
                            <Shuffle size={12} strokeWidth={2.5} aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    </div>

                    <AnimatePresence initial={false}>
                      {nameColorOpen && (
                        <motion.div
                          key="profile-name-color-tray"
                          className="profileNameColorTray"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                        >
                          <div className="profileNameColorTrayInner">
                            <div className="profileNameColorHeader">
                              <span>Colore del nome</span>
                              <span
                                className="profileNameColorCurrent"
                                style={
                                  settings.profileNameColor
                                    ? { color: settings.profileNameColor }
                                    : undefined
                                }
                              >
                                {activeColorLabel}
                              </span>
                            </div>
                            <div className="profileNameColorGrid" role="radiogroup" aria-label="Colore del nome">
                              {NAME_COLOR_PRESETS.map((preset) => {
                                const active = settings.profileNameColor === preset.id;
                                const isRandom = !preset.hex;
                                return (
                                  <button
                                    key={preset.id || 'random'}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    className={`profileNameColorChip tapScaleBtn${
                                      active ? ' active' : ''
                                    }`}
                                    style={
                                      active && preset.hex
                                        ? { borderColor: preset.hex }
                                        : undefined
                                    }
                                    onClick={() =>
                                      onUpdateSettings({ profileNameColor: preset.id })
                                    }
                                  >
                                    <span
                                      className={`profileNameColorDot${
                                        isRandom ? ' isRandom' : ''
                                      }`}
                                      style={
                                        preset.hex
                                          ? { backgroundColor: preset.hex }
                                          : undefined
                                      }
                                    >
                                      {isRandom && (
                                        <Shuffle size={10} strokeWidth={2.6} aria-hidden="true" />
                                      )}
                                    </span>
                                    <span className="profileNameColorLabel">{preset.label}</span>
                                  </button>
                                );
                              })}

                              <label
                                className={`profileNameCustomBtn tapScaleBtn${
                                  isCustomNameColor ? ' active' : ''
                                }`}
                                title="Scegli colore personalizzato"
                                style={
                                  isCustomNameColor
                                    ? { borderColor: settings.profileNameColor }
                                    : undefined
                                }
                              >
                                {isCustomNameColor ? (
                                  <span
                                    className="profileNameColorDot"
                                    style={{ backgroundColor: settings.profileNameColor }}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Pipette size={13.5} strokeWidth={2.2} aria-hidden="true" />
                                )}
                                <span>
                                  {isCustomNameColor
                                    ? `Custom · ${settings.profileNameColor.toUpperCase()}`
                                    : 'Custom'}
                                </span>
                                <input
                                  type="color"
                                  className="profileNameCustomInput"
                                  aria-label="Scegli colore personalizzato"
                                  value={settings.profileNameColor || '#e50914'}
                                  onChange={(e) => {
                                    const hex = e.target.value.trim().toLowerCase();
                                    if (/^#[0-9a-f]{6}$/.test(hex)) {
                                      onUpdateSettings({ profileNameColor: hex });
                                    }
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <p className="profileFieldHint">
                      Viene usato automaticamente nelle stanze Watch Party.
                    </p>
                  </div>
                </div>

                {onGenerateSyncCode && onClaimSyncCode && (
                  <>
                    <div className="settingsEyebrow">Sincronizzazione dispositivi</div>
                    <div className="settingsCard">
                      <div className="syncCardBlock">
                        <div className="syncHeaderRow">
                          <div className="syncHeaderLeft">
                            <span
                              className={`syncIconTile${syncLinked ? ' active' : ''}`}
                              aria-hidden="true"
                            >
                              {syncLinked ? (
                                <ShieldCheck size={18} strokeWidth={2.1} />
                              ) : (
                                <Link2 size={18} strokeWidth={2.1} />
                              )}
                            </span>
                            <div className="syncStatusCopy">
                              <span className="syncStatusTitleRow">
                                <span className="syncStatusTitle">
                                  {syncLinked ? 'Sincronizzazione attiva' : 'Collega PC e Android'}
                                </span>
                                {syncLinked && <span className="syncStatusDot" aria-hidden="true" />}
                              </span>
                              <span className="syncStatusSub">
                                {syncLinked
                                  ? 'Profilo, liste e avanzamenti si aggiornano in tempo reale.'
                                  : 'Sincronizza profilo, liste e riproduzione senza account.'}
                              </span>
                            </div>
                          </div>

                          {syncLinked && onUnlinkSync && (
                            <button
                              type="button"
                              className={`syncUnlinkBtn tapScaleBtn${confirmAction === 'unlink' ? ' isConfirming' : ''}`}
                              aria-label="Scollega questo dispositivo"
                              title="Scollega questo dispositivo"
                              onClick={() => {
                                if (confirmAction !== 'unlink') {
                                  armConfirm('unlink');
                                  return;
                                }
                                clearConfirm();
                                setPairCodeData(null);
                                setSyncError('');
                                onUnlinkSync();
                                showToast('Dispositivo scollegato');
                              }}
                            >
                              <Unlink size={13} strokeWidth={2.2} />
                              <span>{confirmAction === 'unlink' ? 'Conferma?' : 'Scollega'}</span>
                            </button>
                          )}
                        </div>

                        {syncLinked && (
                          <div className="syncMetaStrip">
                            <span className="syncMetaPill">
                              <Lock size={11} strokeWidth={2.3} aria-hidden="true" />
                              <span>Cifrata E2E</span>
                            </span>
                            <span className="syncMetaPill isLive">
                              <RefreshCw size={11} strokeWidth={2.3} aria-hidden="true" />
                              <span>Automatica</span>
                            </span>
                          </div>
                        )}

                        <button
                          type="button"
                          className="syncPrimaryBtn tapScaleBtn"
                          disabled={pairBusy}
                          onClick={handleGenerateCodeClick}
                        >
                          {pairBusy ? (
                            <Loader2 size={16} className="spinSlow" />
                          ) : (
                            <Link2 size={16} strokeWidth={2.2} />
                          )}
                          <span>
                            {pairBusy
                              ? 'Generazione codice…'
                              : syncLinked
                                ? 'Collega un altro dispositivo'
                                : 'Genera codice di collegamento'}
                          </span>
                        </button>

                        <AnimatePresence initial={false}>
                          {pairCodeData && (
                            <motion.div
                              key="sync-code-box"
                              className="syncCodeBox"
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                            >
                              <div className="syncCodeBoxInner">
                                <div className="syncCodeTop">
                                  <span className="syncCodeValue">{pairCodeData.formattedCode}</span>
                                  <button
                                    type="button"
                                    className="syncCopyBtn tapScaleBtn"
                                    onClick={handleCopySyncCode}
                                  >
                                    <Copy size={13.5} />
                                    <span>Copia</span>
                                  </button>
                                </div>
                                <span className="syncCodeMeta">
                                  Inseriscilo sull&apos;altro dispositivo · Scade tra{' '}
                                  {Math.floor(pairCountdownSec / 60)}:
                                  {String(pairCountdownSec % 60).padStart(2, '0')}
                                </span>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {!syncLinked && (
                          <>
                            <div className="settingsDivider" style={{ margin: '2px 0' }} />
                            <form className="syncClaimBlock" onSubmit={handleClaimCodeSubmit}>
                              <span className="profileFieldLabel">Hai già un codice?</span>
                              <div className="syncClaimRow">
                                <input
                                  type="text"
                                  className="partyInput syncClaimInput"
                                  placeholder="Es. K7M-4QP"
                                  maxLength={7}
                                  value={claimInput}
                                  onChange={(e) => {
                                    setSyncError('');
                                    setClaimInput(e.target.value.toUpperCase());
                                  }}
                                  autoCapitalize="characters"
                                  autoCorrect="off"
                                  spellCheck={false}
                                />
                                <button
                                  type="submit"
                                  className="syncClaimBtn tapScaleBtn"
                                  disabled={claimBusy || claimInput.replace(/[^A-Z0-9]/gi, '').length < 6}
                                >
                                  {claimBusy ? <Loader2 size={15} className="spinSlow" /> : 'Collega'}
                                </button>
                              </div>
                            </form>
                          </>
                        )}

                        {syncError && <p className="syncErrorText">{syncError}</p>}
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            )}

            {subRoute === 'appearance' && (
              <motion.div
                key="settings-sub-appearance"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsCard">
                  <div className="settingsCardBlock">
                    <div className="settingsBlockLabel">Tema interfaccia</div>
                    <div className="themeGrid">
                      {THEMES.map((t) => {
                        const active = settings.theme === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={`themeSwatchBtn${active ? ' active' : ''}`}
                            onClick={() => onUpdateSettings({ theme: t.id })}
                          >
                            <span
                              className="themePreviewMini"
                              style={{ background: t.bg, borderColor: t.ring }}
                            >
                              <span
                                className="themePreviewBar"
                                style={{ background: t.surface }}
                              />
                              <span className="themePreviewDot" />
                            </span>
                            <span className="themeSwatchInfo">
                              <span className="themeSwatchName">{t.name}</span>
                              <span className="themeSwatchDesc">{t.desc}</span>
                            </span>
                            {active && (
                              <span className="themeCheckBadge" aria-hidden="true">
                                <Check size={12} strokeWidth={3} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Colore accento</div>
                      <div className="settingsRowDesc">
                        Barra progresso player, badge e dettagli
                      </div>
                    </div>
                    <div className="accentSwatchRow" role="radiogroup" aria-label="Colore accento">
                      {(Object.keys(ACCENT_COLORS) as AccentId[]).map((id) => {
                        const c = ACCENT_COLORS[id];
                        const active = settings.accent === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-label={c.label}
                            title={c.label}
                            className={`accentDotBtn${active ? ' active' : ''}`}
                            onClick={() => onUpdateSettings({ accent: id })}
                          >
                            <span className="accentDotFill" style={{ background: c.hex }} />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsCardBlock">
                    <div className="settingsBlockLabel">Schermata iniziale</div>
                    <div
                      className="filterPills gpuSegmented settingsFullSegmented"
                      role="tablist"
                      aria-label="Schermata iniziale"
                      style={
                        {
                          '--seg-idx': startTabSegIdx,
                          '--seg-count': START_TAB_OPTIONS.length,
                        } as React.CSSProperties
                      }
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {START_TAB_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={settings.startTab === opt.id}
                          className={`filterPillBtn${settings.startTab === opt.id ? ' active' : ''}`}
                          onClick={() => onUpdateSettings({ startTab: opt.id })}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Griglia poster mobile</div>
                      <div className="settingsRowDesc">
                        Colonne in Novità, Esplora, Cerca e Libreria
                      </div>
                    </div>
                    <div
                      className="filterPills gpuSegmented"
                      role="tablist"
                      aria-label="Colonne griglia"
                      style={{ '--seg-idx': gridSegIdx, '--seg-count': 2 } as React.CSSProperties}
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {([2, 3] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          role="tab"
                          aria-selected={settings.mobileGridCols === cols}
                          className={`filterPillBtn${settings.mobileGridCols === cols ? ' active' : ''}`}
                          onClick={() => onUpdateSettings({ mobileGridCols: cols })}
                        >
                          <span>{cols} col</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Mostra voti sui poster</div>
                      <div className="settingsRowDesc">
                        Nascondilo per copertine completamente pulite
                      </div>
                    </div>
                    {renderSwitch(
                      settings.showRatings,
                      (next) => onUpdateSettings({ showRatings: next }),
                      'Mostra voti sui poster'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Scorrimento automatico banner</div>
                      <div className="settingsRowDesc">Cambia slide in evidenza ogni 8 secondi</div>
                    </div>
                    {renderSwitch(
                      settings.heroAutoplay,
                      (next) => onUpdateSettings({ heroAutoplay: next }),
                      'Scorrimento automatico banner'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Riduci animazioni</div>
                      <div className="settingsRowDesc">
                        Transizioni più rapide e leggere per risparmio batteria
                      </div>
                    </div>
                    {renderSwitch(
                      settings.reducedMotion,
                      (next) => onUpdateSettings({ reducedMotion: next }),
                      'Riduci animazioni'
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {subRoute === 'glass' && (
              <motion.div
                key="settings-sub-glass"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                {/* Sonora-style Live Optical Preview Stage */}
                <div className="glassPreviewStage" aria-label="Anteprima live LiquidGlass">
                  <div className="glassPreviewStripes" aria-hidden="true">
                    <span className="glassPreviewStripe light" />
                    <span className="glassPreviewStripe dark" />
                    <span className="glassPreviewStripe light" />
                    <span className="glassPreviewStripe dark" />
                    <span className="glassPreviewStripe light" />
                    <span className="glassPreviewStripe dark" />
                  </div>

                  <div className="glassPreviewTopPills">
                    <LiquidButton
                      variant="tinted"
                      tint={lg.primaryTint}
                      theme="dark"
                      shape="capsule"
                      size="sm"
                      blur={Math.max(1, lg.blur * 0.6)}
                      refractionHeight={10}
                      refractionAmount={lg.refraction}
                      chromaticAberration={lg.chromatic ? 0.55 : 0}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      style={{ color: lg.primaryTintText }}
                      onClick={() => showToast('Tinted Glass')}
                    >
                      Tinted
                    </LiquidButton>

                    <LiquidButton
                      variant="regular"
                      theme="dark"
                      shape="capsule"
                      size="sm"
                      blur={lg.blur}
                      refractionHeight={10}
                      refractionAmount={lg.refraction}
                      surfaceColor={lg.controlSurface}
                      chromaticAberration={lg.chromatic ? 0.55 : 0}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      onClick={() => showToast('Frosted Surface')}
                    >
                      Surface
                    </LiquidButton>
                  </div>

                  <div className="glassPreviewNavWrap">
                    <LiquidBottomTabs
                      items={glassPreviewItems}
                      activeId={glassPreviewTab}
                      onChange={setGlassPreviewTab}
                      variant="regular"
                      theme="dark"
                      accentColor={lg.navActiveColor}
                      barBlur={lg.blur}
                      barRefractionAmount={lg.refraction}
                      barSurfaceColor={lg.neutralSurface}
                      chromaticAberration={lg.chromatic ? 0.75 : 0}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      showLabels
                      className="lumaLiquidTabs lumaGlassPreviewTabs"
                      ariaLabel="Anteprima barra LiquidGlass"
                    />
                  </div>
                </div>

                <div className="settingsEyebrow" style={{ marginTop: 4 }}>
                  Profilo vetro & ottica
                </div>
                <div className="settingsCard">
                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Attiva Liquid Glass</div>
                      <div className="settingsRowDesc">
                        Applica il motore ottico su navbar, bottoni, player e modali
                      </div>
                    </div>
                    {renderSwitch(
                      settings.liquidGlassMobile,
                      (next) => {
                        onUpdateSettings({ liquidGlassMobile: next });
                        showToast(next ? 'Liquid Glass attivo' : 'Vetro classico attivo');
                      },
                      'Attiva Liquid Glass'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className={`settingsCardBlock${!settings.liquidGlassMobile ? ' isGlassDimmed' : ''}`}>
                    <div className="settingsBlockLabel">Profilo ottico LiquidGlass</div>
                    <div
                      className="filterPills gpuSegmented settingsFullSegmented"
                      role="tablist"
                      aria-label="Profilo ottico LiquidGlass"
                      style={
                        {
                          '--seg-idx': glassProfileSegIdx,
                          '--seg-count': GLASS_PROFILE_OPTIONS.length,
                        } as React.CSSProperties
                      }
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {GLASS_PROFILE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={settings.glassProfile === opt.id}
                          disabled={!settings.liquidGlassMobile}
                          className={`filterPillBtn${settings.glassProfile === opt.id ? ' active' : ''}`}
                          onClick={() => handleSelectGlassProfile(opt.id)}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className={`settingsCardBlock glassSliderBlock${!settings.liquidGlassMobile ? ' isGlassDimmed' : ''}`}>
                    <LiquidSlider
                      value={settings.glassRefraction}
                      min={0}
                      max={42}
                      step={1}
                      label="Intensità rifrazione lente"
                      formatValue={(v) => `${Math.round(v)} px`}
                      activeColor={toggleActiveColor}
                      theme="dark"
                      disabled={!settings.liquidGlassMobile}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      onChange={(val) =>
                        onUpdateSettings({
                          glassRefraction: Math.round(val),
                          glassProfile: 'balanced',
                        })
                      }
                    />
                  </div>

                  <div className="settingsDivider" />

                  <div className={`settingsCardBlock glassSliderBlock${!settings.liquidGlassMobile ? ' isGlassDimmed' : ''}`}>
                    <LiquidSlider
                      value={settings.glassBlur}
                      min={0}
                      max={12}
                      step={0.5}
                      label="Sfocatura vetro (Blur)"
                      formatValue={(v) => `${v.toFixed(1)} px`}
                      activeColor={toggleActiveColor}
                      theme="dark"
                      disabled={!settings.liquidGlassMobile}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      onChange={(val) =>
                        onUpdateSettings({
                          glassBlur: Math.round(val * 2) / 2,
                          glassProfile: 'balanced',
                        })
                      }
                    />
                  </div>

                  <div className="settingsDivider" />

                  <div className={`settingsCardBlock glassSliderBlock${!settings.liquidGlassMobile ? ' isGlassDimmed' : ''}`}>
                    <LiquidSlider
                      value={Math.round(settings.glassSurfaceOpacity * 100)}
                      min={2}
                      max={26}
                      step={1}
                      label="Opacità superficie vetro"
                      formatValue={(v) => `${Math.round(v)}%`}
                      activeColor={toggleActiveColor}
                      theme="dark"
                      disabled={!settings.liquidGlassMobile}
                      disableSvgFilter={!settings.liquidGlassMobile}
                      onChange={(val) =>
                        onUpdateSettings({
                          glassSurfaceOpacity: Math.round(val) / 100,
                        })
                      }
                    />
                  </div>

                  <div className="settingsDivider" />

                  <div className={`settingsRow${!settings.liquidGlassMobile ? ' isGlassDimmed' : ''}`}>
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Dispersione cromatica sui bordi</div>
                      <div className="settingsRowDesc">
                        Rifrazione prismatica RGB sui contorni della lente
                      </div>
                    </div>
                    {renderSwitch(
                      settings.glassChromatic,
                      (next) => onUpdateSettings({ glassChromatic: next }),
                      'Dispersione cromatica sui bordi'
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {subRoute === 'playback' && (
              <motion.div
                key="settings-sub-playback"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsCard">
                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Salto rapido</div>
                      <div className="settingsRowDesc">Durata pulsanti ± nel player video</div>
                    </div>
                    <div
                      className="filterPills gpuSegmented"
                      role="tablist"
                      aria-label="Secondi salto rapido"
                      style={{ '--seg-idx': skipSegIdx, '--seg-count': 4 } as React.CSSProperties}
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {SKIP_VALUES.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          role="tab"
                          aria-selected={settings.skipSeconds === sec}
                          className={`filterPillBtn${settings.skipSeconds === sec ? ' active' : ''}`}
                          style={{ padding: '6px 9px' }}
                          onClick={() => onUpdateSettings({ skipSeconds: sec })}
                        >
                          <span>{sec}s</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsCardBlock">
                    <div className="settingsBlockLabel">Orientamento fullscreen mobile</div>
                    <div
                      className="filterPills gpuSegmented settingsFullSegmented"
                      role="tablist"
                      aria-label="Orientamento fullscreen mobile"
                      style={
                        {
                          '--seg-idx': oriSegIdx,
                          '--seg-count': ORIENTATION_OPTIONS.length,
                        } as React.CSSProperties
                      }
                    >
                      <span className="gpuSegSlider" aria-hidden="true" />
                      {ORIENTATION_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          role="tab"
                          aria-selected={settings.fullscreenOrientation === opt.id}
                          className={`filterPillBtn${settings.fullscreenOrientation === opt.id ? ' active' : ''}`}
                          onClick={() => onUpdateSettings({ fullscreenOrientation: opt.id })}
                        >
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Anteprima trailer nella scheda</div>
                      <div className="settingsRowDesc">
                        Avvia il trailer muto in copertina dopo 4 secondi
                      </div>
                    </div>
                    {renderSwitch(
                      settings.trailerPreview,
                      (next) => onUpdateSettings({ trailerPreview: next }),
                      'Anteprima trailer nella scheda'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Prossimo episodio automatico</div>
                      <div className="settingsRowDesc">
                        Avvia subito l’episodio successivo al termine
                      </div>
                    </div>
                    {renderSwitch(
                      settings.autoNextEpisode,
                      (next) => onUpdateSettings({ autoNextEpisode: next }),
                      'Prossimo episodio automatico'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Salva punto di visione</div>
                      <div className="settingsRowDesc">Aggiorna la riga “Continua a guardare”</div>
                    </div>
                    {renderSwitch(
                      settings.saveWatchHistory,
                      (next) => onUpdateSettings({ saveWatchHistory: next }),
                      'Salva punto di visione'
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {subRoute === 'party' && (
              <motion.div
                key="settings-sub-party"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsCard">
                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Bolle chat sopra il video</div>
                      <div className="settingsRowDesc">
                        Mostra i messaggi in arrivo quando il pannello chat è chiuso
                      </div>
                    </div>
                    {renderSwitch(
                      settings.partyFloatingBubbles,
                      (next) => onUpdateSettings({ partyFloatingBubbles: next }),
                      'Bolle chat sopra il video'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Apri chat automaticamente</div>
                      <div className="settingsRowDesc">
                        Mostra subito la chat quando crei o entri in una stanza
                      </div>
                    </div>
                    {renderSwitch(
                      settings.partyAutoOpenChat,
                      (next) => onUpdateSettings({ partyAutoOpenChat: next }),
                      'Apri chat automaticamente'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Tutti controllano il video</div>
                      <div className="settingsRowDesc">
                        Permesso predefinito quando crei una nuova stanza
                      </div>
                    </div>
                    {renderSwitch(
                      settings.partyDefaultAllowAll,
                      (next) => onUpdateSettings({ partyDefaultAllowAll: next }),
                      'Tutti controllano il video'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Vibrazione allo swipe per rispondere</div>
                      <div className="settingsRowDesc">
                        Feedback aptico quando trascini un messaggio per citarlo
                      </div>
                    </div>
                    {renderSwitch(
                      settings.partySwipeHaptics,
                      (next) => {
                        onUpdateSettings({ partySwipeHaptics: next });
                        if (next) {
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
                      },
                      'Vibrazione allo swipe per rispondere'
                    )}
                  </div>

                  <div className="settingsDivider" />

                  <div className="settingsRow">
                    <div className="settingsRowCopy">
                      <div className="settingsRowTitle">Foto profilo in chat</div>
                      <div className="settingsRowDesc">
                        Mostra gli avatar circolari accanto ai messaggi degli amici
                      </div>
                    </div>
                    {renderSwitch(
                      settings.partyShowAvatars,
                      (next) => onUpdateSettings({ partyShowAvatars: next }),
                      'Foto profilo in chat'
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {subRoute === 'data' && (
              <motion.div
                key="settings-sub-data"
                className="settingsRoutePane"
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18, transition: { duration: 0.16, ease: 'easeOut' } }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="settingsCard settingsStorageCard">
                  <div className="settingsStorageHead">
                    <span className="settingsStorageTitle">Spazio utilizzato da Luma</span>
                    <span className="settingsStorageTotal">{formatKb(storageStats.total)}</span>
                  </div>

                  <div className="settingsStorageBar" aria-hidden="true">
                    {storageStats.segments.map((seg) => (
                      <span
                        key={seg.id}
                        className="settingsStorageSeg"
                        style={{
                          flexGrow: seg.pct,
                          backgroundColor: seg.color,
                        }}
                      />
                    ))}
                  </div>

                  <div className="settingsStorageLegend">
                    {storageStats.segments.map((seg) => (
                      <div key={seg.id} className="settingsStorageLegendRow">
                        <span className="settingsStorageLegendLeft">
                          <span
                            className="settingsStorageDot"
                            style={{ backgroundColor: seg.color }}
                            aria-hidden="true"
                          />
                          <span className="settingsStorageLegendName">{seg.label}</span>
                        </span>
                        <span className="settingsStorageLegendVal">{seg.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="settingsEyebrow" style={{ marginTop: 6 }}>
                  Backup & Ripristino
                </div>
                <div className="settingsPillStack">
                  <button
                    type="button"
                    className="settingsPillActionBtn tapScaleBtn"
                    onClick={handleExport}
                  >
                    <Download size={17} strokeWidth={2.1} />
                    <span>Esporta backup JSON</span>
                  </button>
                  <button
                    type="button"
                    className="settingsPillActionBtn tapScaleBtn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={17} strokeWidth={2.1} />
                    <span>Importa backup JSON</span>
                  </button>
                </div>

                <div className="settingsEyebrow" style={{ marginTop: 6 }}>
                  Pulizia archivio
                </div>
                <div className="settingsPillStack">
                  <button
                    type="button"
                    className={`settingsPillActionBtn danger tapScaleBtn${confirmAction === 'searches' ? ' isConfirming' : ''}`}
                    disabled={recentCount === 0}
                    onClick={() => {
                      if (confirmAction !== 'searches') {
                        armConfirm('searches');
                        return;
                      }
                      clearConfirm();
                      onClearSearches();
                      setRecentCount(0);
                      showToast('Ricerche recenti svuotate');
                    }}
                  >
                    <Trash2 size={16} strokeWidth={2.1} />
                    <span>
                      {confirmAction === 'searches'
                        ? 'Tocca di nuovo per svuotare le ricerche'
                        : 'Svuota ricerche recenti'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`settingsPillActionBtn danger tapScaleBtn${confirmAction === 'history' ? ' isConfirming' : ''}`}
                    disabled={
                      continueList.length === 0 && Object.keys(episodeProgress).length === 0
                    }
                    onClick={() => {
                      if (confirmAction !== 'history') {
                        armConfirm('history');
                        return;
                      }
                      clearConfirm();
                      onClearHistory();
                      showToast('Cronologia azzerata');
                    }}
                  >
                    <Trash2 size={16} strokeWidth={2.1} />
                    <span>
                      {confirmAction === 'history'
                        ? 'Tocca di nuovo per azzerare la cronologia'
                        : 'Azzera cronologia di visione'}
                    </span>
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  style={{ display: 'none' }}
                  onChange={handleImportFile}
                />

                {updateStatus?.supported && (
                  <>
                    <div className="settingsEyebrow" style={{ marginTop: 6 }}>
                      Aggiornamenti
                    </div>
                    <div className="settingsPillStack">
                      <button
                        type="button"
                        className="settingsPillActionBtn tapScaleBtn"
                        disabled={
                          updateStatus.state === 'checking' ||
                          updateStatus.state === 'downloading' ||
                          updateStatus.state === 'installing'
                        }
                        onClick={() => {
                          if (updateStatus.state === 'available' && updateStatus.version) {
                            onOpenUpdateModal?.();
                          } else {
                            onCheckUpdates?.();
                          }
                        }}
                      >
                        <RefreshCw
                          size={16}
                          strokeWidth={2.1}
                          className={updateStatus.state === 'checking' ? 'spinSlow' : undefined}
                        />
                        <span>
                          {updateStatus.state === 'checking'
                            ? 'Controllo aggiornamenti…'
                            : updateStatus.state === 'available' && updateStatus.version
                              ? `Aggiorna a v${updateStatus.version}`
                              : 'Cerca aggiornamenti'}
                        </span>
                        <span
                          className={`settingsUpdateBadge${updateStatus.state === 'available' ? ' isAvailable' : ''}`}
                        >
                          {updateStatus.state === 'up_to_date'
                            ? `v${updateStatus.installedVersion || APP_VERSION} · Aggiornata`
                            : updateStatus.state === 'available' && updateStatus.version
                              ? `v${updateStatus.version}`
                              : `v${updateStatus.installedVersion || APP_VERSION}`}
                        </span>
                      </button>
                    </div>
                  </>
                )}

                <div className="settingsSonoraFooter">
                  <div className="settingsSonoraFooterTitle">
                    Luma v{updateStatus?.installedVersion || APP_VERSION} · Cinema, Serie & Watch Party
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          </div>
        </div>
      </div>

      <AvatarPickerDrawer
        open={avatarDrawerOpen}
        selectedUrl={settings.profileAvatar}
        onSelect={(url) => {
          if (url) {
            void warmProfileAvatarCache(url);
          } else {
            clearCachedProfileAvatar();
          }
          onUpdateSettings({ profileAvatar: url });
          showToast(url ? 'Foto profilo aggiornata' : 'Foto profilo rimossa');
        }}
        onClose={() => setAvatarDrawerOpen(false)}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            key="settings-toast"
            className={`settingsToast${lg.enabled ? ' isLiquidGlass' : ''}`}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.18 }}
          >
            {lg.enabled ? (
              <LiquidGlassSurface
                variant="regular"
                theme="dark"
                shape="capsule"
                blur={10}
                refractionHeight={12}
                refractionAmount={18}
                className="lumaToastGlass"
              >
                {toast}
              </LiquidGlassSurface>
            ) : (
              toast
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
