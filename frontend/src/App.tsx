import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { fetchHome, fetchSeasonEpisodes, fetchTitleDetail } from './api';
import { ExploreView } from './components/ExploreView';
import { HeroBanner } from './components/HeroBanner';
import { LibraryView } from './components/LibraryView';
import { ContinueCarousel, MediaCarousel } from './components/MediaCarousel';
import { NewReleasesView } from './components/NewReleasesView';
import { PeekModal } from './components/PeekModal';
import { PillNavbar } from './components/PillNavbar';
import { SearchView } from './components/SearchView';
import { SettingsView, type SettingsSubRoute } from './components/SettingsView';
import { TitleDetailPage } from './components/TitleDetailPage';
import { TopHeader } from './components/TopHeader';
import { UpdateModal } from './components/UpdateModal';
import { VideoPlayerDialog } from './components/VideoPlayerDialog';
import { WatchPartyModal } from './components/WatchPartyModal';
import { MobileLiquidGlassProvider } from './components/MobileLiquidGlassContext';
import {
  dismissUpdate,
  fetchUpdateStatus,
  requestAndroidInstallPermission,
  triggerUpdateCheck,
  triggerUpdateInstall,
  type UpdateStatus,
} from './utils/updater';
import { extractRoomCode } from './utils/watchParty';
import { clearCachedProfileAvatar, warmProfileAvatarCache } from './utils/avatarCache';
import {
  claimPairingCode,
  createPairingCode,
  hydrateSyncKeyFromDesktop,
  isDeviceSynced,
  performCloudSync,
  recordContinueChange,
  recordContinueClear,
  recordFavoriteChange,
  recordMyListChange,
  recordSettingsChange,
  subscribeCloudSyncEvents,
  unlinkSyncDevice,
  type MergedSyncResult,
  type SyncAppSnapshot,
} from './utils/cloudSync';
import {
  applySettingsToDocument,
  loadSettings,
  saveSettings,
  type AppSettings,
} from './settings';
import {
  clearContinueWatching,
  clearEpisodeProgress,
  clearRecentSearches,
  getContinueWatching,
  getEpisodeProgressMap,
  getFavorites,
  getMyList,
  getProgressForTitle,
  removeWatchProgress,
  saveEpisodeProgress,
  saveWatchProgress,
  setContinueWatchingAll,
  setEpisodeProgressMap,
  setFavoritesAll,
  setMyListAll,
  toggleFavoriteItem,
  toggleMyListItem,
} from './storage';
import type {
  CarouselVariant,
  EpisodeProgressMap,
  GenreItem,
  HomeResponse,
  MediaItem,
  NavTab,
  PlaybackRequest,
  WatchPartySession,
  WatchProgressItem,
} from './types';

const TAB_ORDER: Record<NavTab, number> = {
  home: 0,
  news: 1,
  explore: 2,
  library: 3,
  search: 4,
};

type TransitionDir = 'forward' | 'backward' | 'up';

interface RouteSnapshot {
  vela: true;
  tab: NavTab;
  exploreGenreId: number | null;
  detailStack: MediaItem[];
  settingsOpen: boolean;
  settingsSubRoute?: SettingsSubRoute;
  playerOpen: boolean;
}

function pickRowVariant(rowId: string, index: number): CarouselVariant {
  if (rowId === 'trending') return 'ranked';
  if (rowId === 'top-tv' || rowId === 'genre-fantasy') return 'featured';
  if (index === 3 && rowId === 'recent') return 'featured';
  return 'poster';
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const initial = loadSettings();
    applySettingsToDocument(initial);
    return initial;
  });

  const [activeTab, setActiveTab] = useState<NavTab>(() => settings.startTab || 'home');
  const [exitingTab, setExitingTab] = useState<NavTab | null>(null);
  const [exitingScrollY, setExitingScrollY] = useState(0);
  const [navDir, setNavDir] = useState<TransitionDir>('forward');
  const [transitionTick, setTransitionTick] = useState(0);
  const exitTimerRef = useRef<number | null>(null);

  const [visitedTabs, setVisitedTabs] = useState<Record<NavTab, boolean>>(() => {
    const start = settings.startTab || 'home';
    return {
      home: start === 'home',
      news: start === 'news',
      explore: start === 'explore',
      library: start === 'library',
      search: false,
    };
  });

  const [exploreGenreId, setExploreGenreId] = useState<number | null>(null);
  const [exploreGenreNonce, setExploreGenreNonce] = useState(0);
  const lastNonSearchTabRef = useRef<Exclude<NavTab, 'search'>>(settings.startTab || 'home');
  const [homeData, setHomeData] = useState<HomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState('');

  const [myList, setMyList] = useState<MediaItem[]>(() => getMyList());
  const [favorites, setFavorites] = useState<MediaItem[]>(() => getFavorites());
  const [continueList, setContinueList] = useState<WatchProgressItem[]>(() => getContinueWatching());
  const [episodeProgress, setEpisodeProgress] = useState<EpisodeProgressMap>(() =>
    getEpisodeProgressMap()
  );
  const [detailStack, setDetailStack] = useState<MediaItem[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSubRoute, setSettingsSubRoute] = useState<SettingsSubRoute>(null);
  const [playbackReq, setPlaybackReq] = useState<PlaybackRequest | null>(null);
  const [peekItem, setPeekItem] = useState<MediaItem | null>(null);
  const [partyModalTarget, setPartyModalTarget] = useState<PlaybackRequest | null>(null);
  const [partyInviteCode, setPartyInviteCode] = useState<string | null>(null);
  const [partyJoinOpen, setPartyJoinOpen] = useState(false);
  const [partySession, setPartySession] = useState<WatchPartySession | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [syncLinked, setSyncLinked] = useState<boolean>(() => isDeviceSynced());
  const [syncPairedNonce, setSyncPairedNonce] = useState(0);
  const lastOfferedVersionRef = useRef<string | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const syncSnapshotRef = useRef<SyncAppSnapshot>({
    myList,
    favorites,
    continueList,
    episodeProgress,
    settings,
  });
  syncSnapshotRef.current = { myList, favorites, continueList, episodeProgress, settings };

  const activeTabRef = useRef<NavTab>('home');
  const exploreGenreRef = useRef<number | null>(null);
  const detailStackRef = useRef<MediaItem[]>([]);
  const settingsOpenRef = useRef(false);
  const settingsSubRouteRef = useRef<SettingsSubRoute>(null);
  const playbackReqRef = useRef<PlaybackRequest | null>(null);
  const historyDepthRef = useRef(0);

  activeTabRef.current = activeTab;
  exploreGenreRef.current = exploreGenreId;
  detailStackRef.current = detailStack;
  settingsOpenRef.current = settingsOpen;
  settingsSubRouteRef.current = settingsSubRoute;
  playbackReqRef.current = playbackReq;

  const savedIds = useMemo(() => new Set(myList.map((m) => m.id)), [myList]);
  const favoriteIds = useMemo(() => new Set(favorites.map((m) => m.id)), [favorites]);
  const activeDetail = detailStack.length > 0 ? detailStack[detailStack.length - 1] : null;

  const latestItems = useMemo(
    () => homeData?.rows.find((r) => r.id === 'latest')?.items || [],
    [homeData]
  );
  const recentItems = useMemo(
    () => homeData?.rows.find((r) => r.id === 'recent')?.items || [],
    [homeData]
  );

  useEffect(() => {
    let disposed = false;
    const timer = window.setTimeout(async () => {
      const st = await fetchUpdateStatus();
      if (disposed || !st || !st.supported) return;
      setUpdateStatus(st);
      if (st.state === 'available' || st.state === 'downloading') {
        setUpdateModalOpen(true);
        return;
      }
      if (st.state === 'idle') {
        const next = await triggerUpdateCheck(false);
        if (!disposed && next) setUpdateStatus(next);
      }
    }, 3000);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!updateStatus?.supported) return;
    const active =
      updateStatus.state === 'checking' ||
      updateStatus.state === 'downloading' ||
      updateStatus.state === 'installing';
    if (!active) return;

    let disposed = false;
    const id = window.setInterval(async () => {
      const next = await fetchUpdateStatus();
      if (disposed || !next) return;
      setUpdateStatus(next);
      if (next.state === 'available' && next.version) {
        if (next.manual || lastOfferedVersionRef.current !== next.version) {
          lastOfferedVersionRef.current = next.version;
          setUpdateModalOpen(true);
        }
      } else if (next.state === 'downloading' || next.state === 'restarting') {
        setUpdateModalOpen(true);
      } else if (next.state === 'installing' && next.platform === 'android') {
        setUpdateModalOpen(false);
      }
    }, 300);

    return () => {
      disposed = true;
      window.clearInterval(id);
    };
  }, [updateStatus?.supported, updateStatus?.state]);

  useEffect(() => {
    if (settings.profileAvatar) {
      void warmProfileAvatarCache(settings.profileAvatar);
    } else {
      clearCachedProfileAvatar();
    }
  }, [settings.profileAvatar]);

  const handleCheckUpdates = useCallback(async () => {
    const next = await triggerUpdateCheck(true);
    if (next) setUpdateStatus(next);
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    const next = await triggerUpdateInstall();
    if (next) {
      setUpdateStatus(next);
      if (next.state === 'failed' && next.reason === 'permission') {
        requestAndroidInstallPermission();
      }
    }
  }, []);

  const handleRequestUpdatePermission = useCallback(() => {
    requestAndroidInstallPermission();
  }, []);

  const handleDismissUpdate = useCallback(async () => {
    setUpdateModalOpen(false);
    const next = await dismissUpdate();
    if (next) setUpdateStatus(next);
  }, []);

  useEffect(() => {
    const onCtxMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target.closest('input, textarea, .detailPagePlot, .detailPageTitle, .detailCreditVal')
      ) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onCtxMenu);
    return () => window.removeEventListener('contextmenu', onCtxMenu);
  }, []);

  useEffect(() => {
    if (playbackReq) {
      document.title = `${playbackReq.titleName} · Luma`;
    } else if (settingsOpen) {
      document.title = 'Impostazioni · Luma';
    } else if (activeDetail) {
      document.title = `${activeDetail.name} · Luma`;
    } else if (activeTab === 'news') {
      document.title = 'Novità · Luma';
    } else if (activeTab === 'explore') {
      document.title = 'Esplora · Luma';
    } else if (activeTab === 'library') {
      document.title = 'Libreria · Luma';
    } else if (activeTab === 'search') {
      document.title = 'Cerca · Luma';
    } else {
      document.title = 'Luma — Cinema & Serie';
    }
  }, [activeTab, activeDetail, settingsOpen, playbackReq]);

  const animateTabChange = useCallback((fromTab: NavTab, nextTab: NavTab) => {
    if (fromTab === nextTab) return;
    const dir: TransitionDir =
      nextTab === 'search' || fromTab === 'search'
        ? 'up'
        : TAB_ORDER[nextTab] > TAB_ORDER[fromTab]
          ? 'forward'
          : 'backward';

    if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current);
    setExitingScrollY(window.scrollY || 0);
    setExitingTab(fromTab);
    setNavDir(dir);
    setActiveTab(nextTab);
    if (nextTab !== 'search') {
      lastNonSearchTabRef.current = nextTab;
    }
    setTransitionTick((t) => t + 1);
    setVisitedTabs((prev) => (prev[nextTab] ? prev : { ...prev, [nextTab]: true }));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

    exitTimerRef.current = window.setTimeout(() => {
      setExitingTab(null);
    }, 360);
  }, []);

  const pushRouteSnapshot = useCallback((snap: Omit<RouteSnapshot, 'vela'>) => {
    const full: RouteSnapshot = { vela: true, ...snap };
    historyDepthRef.current += 1;
    try {
      window.history.pushState(full, '');
    } catch {
    }
  }, []);

  useEffect(() => {
    const baseSnap: RouteSnapshot = {
      vela: true,
      tab: activeTabRef.current,
      exploreGenreId: null,
      detailStack: [],
      settingsOpen: false,
      playerOpen: false,
    };
    try {
      window.history.replaceState(baseSnap, '');
    } catch {
    }

    const onPopState = (e: PopStateEvent) => {
      if (historyDepthRef.current > 0) {
        historyDepthRef.current -= 1;
      }
      const st = e.state as RouteSnapshot | null;
      if (!st || !st.vela) {
        if (playbackReqRef.current) {
          setPlaybackReq(null);
        } else if (settingsOpenRef.current && settingsSubRouteRef.current !== null) {
          setSettingsSubRoute(null);
        } else if (settingsOpenRef.current) {
          setSettingsOpen(false);
        } else if (detailStackRef.current.length > 0) {
          setDetailStack((prev) => prev.slice(0, -1));
        } else if (activeTabRef.current !== 'home') {
          animateTabChange(activeTabRef.current, 'home');
        }
        return;
      }

      if (!st.playerOpen && playbackReqRef.current) {
        setPlaybackReq(null);
      }
      setSettingsOpen(Boolean(st.settingsOpen));
      setSettingsSubRoute(st.settingsOpen ? (st.settingsSubRoute ?? null) : null);
      setDetailStack(Array.isArray(st.detailStack) ? st.detailStack : []);
      setExploreGenreId(st.exploreGenreId ?? null);

      if (st.tab !== activeTabRef.current) {
        animateTabChange(activeTabRef.current, st.tab);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [animateTabChange]);

  useEffect(() => {
    applySettingsToDocument(settings);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    const ctrl = new AbortController();
    setHomeLoading(true);
    setHomeError('');

    fetchHome('all', ctrl.signal)
      .then((data) => {
        setHomeData(data);
        setHomeLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setHomeError(err instanceof Error ? err.message : 'Backend Kotlin non raggiungibile');
        setHomeLoading(false);
      });

    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current);
    };
  }, []);

  const switchTab = useCallback(
    (nextTab: NavTab) => {
      const curTab = activeTabRef.current;
      if (nextTab === curTab) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const nextGenre = nextTab === 'explore' ? exploreGenreRef.current : null;
      if (nextTab !== 'explore') setExploreGenreId(null);
      animateTabChange(curTab, nextTab);
      pushRouteSnapshot({
        tab: nextTab,
        exploreGenreId: nextGenre,
        detailStack: [],
        settingsOpen: false,
        playerOpen: false,
      });
    },
    [animateTabChange, pushRouteSnapshot]
  );

  const applyMergedSync = useCallback((merged: MergedSyncResult) => {
    setMyList(setMyListAll(merged.myList));
    setFavorites(setFavoritesAll(merged.favorites));
    setContinueList(setContinueWatchingAll(merged.continueList));
    setEpisodeProgress(setEpisodeProgressMap(merged.episodeProgress));
    if (merged.settingsPatch) {
      const patch = merged.settingsPatch;
      setSettings((prev) => ({
        ...prev,
        ...patch,
        mobileGridCols: prev.mobileGridCols,
        fullscreenOrientation: prev.fullscreenOrientation,
      }));
    }
  }, []);

  const getSyncSnapshot = useCallback((): SyncAppSnapshot => syncSnapshotRef.current, []);

  const scheduleAutoSync = useCallback(
    (delayMs = 800) => {
      if (!isDeviceSynced()) return;
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void performCloudSync(getSyncSnapshot, applyMergedSync);
      }, delayMs);
    },
    [applyMergedSync, getSyncSnapshot]
  );

  useEffect(() => {
    let disposed = false;
    hydrateSyncKeyFromDesktop().then((linked) => {
      if (!disposed && linked) {
        setSyncLinked(true);
      }
    });
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    if (!syncLinked) return;
    const bootTimer = window.setTimeout(() => {
      void performCloudSync(getSyncSnapshot, applyMergedSync);
    }, 1000);
    const unsubWs = subscribeCloudSyncEvents({
      onVaultUpdated: () => {
        void performCloudSync(getSyncSnapshot, applyMergedSync);
      },
      onDevicePaired: () => {
        setSyncPairedNonce((n) => n + 1);
      },
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void performCloudSync(getSyncSnapshot, applyMergedSync);
      }
    };
    const onFocus = () => {
      void performCloudSync(getSyncSnapshot, applyMergedSync);
    };
    const onOnline = () => {
      void performCloudSync(getSyncSnapshot, applyMergedSync);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(bootTimer);
      unsubWs();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    };
  }, [syncLinked, getSyncSnapshot, applyMergedSync]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  const handleGenerateSyncCode = useCallback(async () => {
    const res = await createPairingCode(getSyncSnapshot, applyMergedSync);
    setSyncLinked(true);
    return res;
  }, [getSyncSnapshot, applyMergedSync]);

  const handleClaimSyncCode = useCallback(
    async (code: string) => {
      await claimPairingCode(code, getSyncSnapshot, applyMergedSync);
      setSyncLinked(true);
    },
    [getSyncSnapshot, applyMergedSync]
  );

  const handleUnlinkSync = useCallback(() => {
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    unlinkSyncDevice();
    setSyncLinked(false);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      const syncableKeys = Object.keys(patch).filter(
        (k) => k !== 'mobileGridCols' && k !== 'fullscreenOrientation'
      );
      if (syncableKeys.length > 0) {
        recordSettingsChange();
        scheduleAutoSync(800);
      }
    },
    [scheduleAutoSync]
  );

  const openDetail = useCallback(
    (item: MediaItem) => {
      const nextStack = [item];
      setDetailStack(nextStack);
      pushRouteSnapshot({
        tab: activeTabRef.current,
        exploreGenreId: exploreGenreRef.current,
        detailStack: nextStack,
        settingsOpen: false,
        playerOpen: false,
      });
    },
    [pushRouteSnapshot]
  );

  const pushRelatedDetail = useCallback(
    (item: MediaItem) => {
      const nextStack = [...detailStackRef.current, item];
      setDetailStack(nextStack);
      pushRouteSnapshot({
        tab: activeTabRef.current,
        exploreGenreId: exploreGenreRef.current,
        detailStack: nextStack,
        settingsOpen: false,
        playerOpen: false,
      });
    },
    [pushRouteSnapshot]
  );

  const navigateBackOneStep = useCallback((fallback: () => void) => {
    if (historyDepthRef.current > 0) {
      window.history.back();
    } else {
      fallback();
    }
  }, []);

  const popDetail = useCallback(() => {
    navigateBackOneStep(() => {
      setDetailStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : []));
    });
  }, [navigateBackOneStep]);

  const handleOpenSettings = useCallback((initialRoute: SettingsSubRoute = null) => {
    setSettingsSubRoute(initialRoute);
    setSettingsOpen(true);
    pushRouteSnapshot({
      tab: activeTabRef.current,
      exploreGenreId: exploreGenreRef.current,
      detailStack: detailStackRef.current,
      settingsOpen: true,
      settingsSubRoute: initialRoute,
      playerOpen: false,
    });
  }, [pushRouteSnapshot]);

  const handleOpenSettingsFromPlayer = useCallback((initialRoute: SettingsSubRoute = 'profile') => {
    setPartySession(null);
    setPlaybackReq(null);
    setSettingsSubRoute(initialRoute);
    setSettingsOpen(true);
    const snap: RouteSnapshot = {
      vela: true,
      tab: activeTabRef.current,
      exploreGenreId: exploreGenreRef.current,
      detailStack: detailStackRef.current,
      settingsOpen: true,
      settingsSubRoute: initialRoute,
      playerOpen: false,
    };
    try {
      window.history.replaceState(snap, '');
    } catch {
    }
  }, []);

  const handleOpenSettingsSubRoute = useCallback((nextRoute: Exclude<SettingsSubRoute, null>) => {
    setSettingsSubRoute(nextRoute);
    pushRouteSnapshot({
      tab: activeTabRef.current,
      exploreGenreId: exploreGenreRef.current,
      detailStack: detailStackRef.current,
      settingsOpen: true,
      settingsSubRoute: nextRoute,
      playerOpen: false,
    });
  }, [pushRouteSnapshot]);

  const handleSettingsBack = useCallback(() => {
    navigateBackOneStep(() => {
      if (settingsSubRouteRef.current !== null) {
        setSettingsSubRoute(null);
      } else {
        setSettingsOpen(false);
      }
    });
  }, [navigateBackOneStep]);

  const startPlayback = useCallback(
    (req: PlaybackRequest) => {
      setPlaybackReq(req);
      pushRouteSnapshot({
        tab: activeTabRef.current,
        exploreGenreId: exploreGenreRef.current,
        detailStack: detailStackRef.current,
        settingsOpen: settingsOpenRef.current,
        playerOpen: true,
      });
    },
    [pushRouteSnapshot]
  );

  const handleClosePlayer = useCallback(() => {
    setPartySession(null);
    navigateBackOneStep(() => setPlaybackReq(null));
  }, [navigateBackOneStep]);

  useEffect(() => {
    if (!playbackReq && partySession) {
      setPartySession(null);
    }
  }, [playbackReq, partySession]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawParty = params.get('party');
    if (rawParty) {
      const code = extractRoomCode(rawParty);
      if (code.length >= 4) {
        setPartyInviteCode(code);
      }
      params.delete('party');
      const cleanUrl = `${window.location.pathname}${
        params.toString() ? `?${params.toString()}` : ''
      }${window.location.hash}`;
      window.history.replaceState(window.history.state, '', cleanUrl);
    }
  }, []);

  const handleStartWatchParty = useCallback(
    (playback: PlaybackRequest, session: WatchPartySession) => {
      setPartyModalTarget(null);
      setPartyInviteCode(null);
      setPartyJoinOpen(false);
      setPartySession(session);

      const isAlreadyPlayingSame = Boolean(
        playbackReq &&
          !playbackReq.isTrailer &&
          playbackReq.titleId === playback.titleId &&
          (playbackReq.episode?.id ?? null) === (playback.episode?.id ?? null)
      );
      if (!isAlreadyPlayingSame) {
        startPlayback(playback);
      }

      if (playback.type === 'tv' && (!playback.episodes || playback.episodes.length === 0)) {
        fetchSeasonEpisodes(playback.titleId, playback.slug, playback.seasonNumber || 1)
          .then((res) => {
            if (!res.episodes?.length) return;
            setPlaybackReq((prev) =>
              prev && prev.titleId === playback.titleId
                ? { ...prev, episodes: res.episodes }
                : prev
            );
          })
          .catch(() => {});
      }
    },
    [playbackReq, startPlayback]
  );

  const handleJumpToGenre = useCallback(
    (genre: GenreItem) => {
      setDetailStack([]);
      setSettingsOpen(false);
      setExploreGenreId(genre.id);
      setExploreGenreNonce((n) => n + 1);
      if (activeTabRef.current !== 'explore') {
        animateTabChange(activeTabRef.current, 'explore');
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      pushRouteSnapshot({
        tab: 'explore',
        exploreGenreId: genre.id,
        detailStack: [],
        settingsOpen: false,
        playerOpen: false,
      });
    },
    [animateTabChange, pushRouteSnapshot]
  );

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (
        playbackReqRef.current ||
        settingsOpenRef.current ||
        detailStackRef.current.length > 0
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
      );
      const isCmdK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
      const isSlash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !inEditable;
      if (isCmdK || isSlash) {
        e.preventDefault();
        if (activeTabRef.current !== 'search') {
          switchTab('search');
        }
        return;
      }
      if (e.key === 'Escape' && activeTabRef.current === 'search') {
        if (
          peekItem ||
          partyModalTarget ||
          partyInviteCode ||
          partyJoinOpen ||
          updateModalOpen
        ) {
          return;
        }
        e.preventDefault();
        switchTab(lastNonSearchTabRef.current || 'home');
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [switchTab, peekItem, partyModalTarget, partyInviteCode, partyJoinOpen, updateModalOpen]);

  const handleToggleSave = useCallback(
    (item: MediaItem) => {
      const { list, added } = toggleMyListItem(item);
      setMyList(list);
      recordMyListChange(item.id, added, added ? item : undefined);
      scheduleAutoSync();
    },
    [scheduleAutoSync]
  );

  const handleToggleFavorite = useCallback(
    (item: MediaItem) => {
      const { list, favorite } = toggleFavoriteItem(item);
      setFavorites(list);
      recordFavoriteChange(item.id, favorite, favorite ? item : undefined);
      scheduleAutoSync();
    },
    [scheduleAutoSync]
  );

  const handleSaveProgress = useCallback(
    (entry: WatchProgressItem) => {
      if (!settings.saveWatchHistory) return;
      const nextList = saveWatchProgress(entry);
      setContinueList(nextList);
      const stillInList = nextList.some((x) => x.id === entry.id);
      recordContinueChange(entry.id, stillInList, stillInList ? entry : undefined);
      if (entry.type === 'tv' && entry.episodeId && entry.duration > 0) {
        setEpisodeProgress(
          saveEpisodeProgress(entry.id, entry.episodeId, entry.currentTime, entry.duration)
        );
      }
      scheduleAutoSync(4000);
    },
    [settings.saveWatchHistory, scheduleAutoSync]
  );

  const handleRemoveContinue = useCallback(
    (id: number) => {
      setContinueList(removeWatchProgress(id));
      recordContinueChange(id, false);
      scheduleAutoSync();
    },
    [scheduleAutoSync]
  );

  const handleOpenPeek = useCallback((item: MediaItem) => {
    setPeekItem(item);
  }, []);

  const handleOpenPeekFromContinue = useCallback(
    (entry: WatchProgressItem) => {
      const known =
        myList.find((m) => m.id === entry.id) ||
        favorites.find((m) => m.id === entry.id) ||
        homeData?.rows.flatMap((r) => r.items).find((m) => m.id === entry.id);
      if (known) {
        setPeekItem(known);
        return;
      }
      setPeekItem({
        id: entry.id,
        slug: entry.slug,
        name: entry.name,
        type: entry.type,
        year: entry.year,
        score: '',
        quality: '',
        seasonsCount: 0,
        cover: entry.cover,
        backdrop: entry.cover,
        poster: '',
        plot: '',
        genres: [],
      });
    },
    [myList, favorites, homeData]
  );

  const handleQuickPlay = useCallback(
    async (item: MediaItem) => {
      const existing = getProgressForTitle(item.id, continueList);
      if (item.type === 'tv') {
        try {
          const detail = await fetchTitleDetail(item.id, item.slug);
          let targetSeason = detail.loadedSeasonNumber || 1;
          let seasonEpisodes = detail.episodes;
          if (existing?.seasonNumber && existing.seasonNumber !== targetSeason) {
            try {
              const sRes = await fetchSeasonEpisodes(detail.id, detail.slug, existing.seasonNumber);
              if (sRes.episodes?.length) {
                targetSeason = existing.seasonNumber;
                seasonEpisodes = sRes.episodes;
              }
            } catch {
            }
          }
          const ep =
            (existing?.episodeId && seasonEpisodes.find((e) => e.id === existing.episodeId)) ||
            (existing?.episodeNumber &&
              seasonEpisodes.find((e) => e.number === existing.episodeNumber)) ||
            seasonEpisodes[0];
          if (!ep) {
            openDetail(item);
            return;
          }
          startPlayback({
            titleId: detail.id,
            slug: detail.slug,
            titleName: detail.name,
            type: 'tv',
            cover: detail.cover || detail.backdrop,
            year: detail.year,
            seasonNumber: targetSeason,
            episode: ep,
            episodes: seasonEpisodes,
            resumeAt: existing?.episodeId === ep.id ? existing.currentTime : 0,
          });
        } catch {
          openDetail(item);
        }
        return;
      }
      startPlayback({
        titleId: item.id,
        slug: item.slug,
        titleName: item.name,
        type: 'movie',
        cover: item.cover || item.backdrop,
        year: item.year,
        resumeAt: existing?.currentTime || 0,
      });
    },
    [continueList, openDetail, startPlayback]
  );

  const handleResumeProgress = useCallback(
    async (entry: WatchProgressItem) => {
      if (entry.type === 'tv') {
        try {
          const detail = await fetchTitleDetail(entry.id, entry.slug);
          let targetSeason = detail.loadedSeasonNumber || 1;
          let seasonEpisodes = detail.episodes;
          if (entry.seasonNumber && entry.seasonNumber !== targetSeason) {
            try {
              const sRes = await fetchSeasonEpisodes(entry.id, entry.slug, entry.seasonNumber);
              if (sRes.episodes?.length) {
                targetSeason = entry.seasonNumber;
                seasonEpisodes = sRes.episodes;
              }
            } catch {
            }
          }
          const ep =
            seasonEpisodes.find((e) => e.id === entry.episodeId) ||
            (entry.episodeNumber
              ? seasonEpisodes.find((e) => e.number === entry.episodeNumber)
              : undefined) ||
            seasonEpisodes[0];
          if (!ep) {
            openDetail({
              id: entry.id,
              slug: entry.slug,
              name: entry.name,
              type: 'tv',
              year: entry.year,
              score: '',
              quality: '',
              seasonsCount: 0,
              cover: entry.cover,
              backdrop: entry.cover,
              poster: '',
              plot: '',
              genres: [],
            });
            return;
          }
          startPlayback({
            titleId: entry.id,
            slug: entry.slug,
            titleName: entry.name,
            type: 'tv',
            cover: entry.cover,
            year: entry.year,
            seasonNumber: targetSeason,
            episode: ep,
            episodes: seasonEpisodes,
            resumeAt: entry.currentTime,
          });
        } catch {
        }
        return;
      }
      startPlayback({
        titleId: entry.id,
        slug: entry.slug,
        titleName: entry.name,
        type: 'movie',
        cover: entry.cover,
        year: entry.year,
        resumeAt: entry.currentTime,
      });
    },
    [openDetail, startPlayback]
  );

  const handleLogoClick = useCallback(() => {
    setDetailStack([]);
    setSettingsOpen(false);
    switchTab('home');
  }, [switchTab]);

  const panelClass = (tab: NavTab) => {
    if (activeTab === tab) {
      return `tabPanel isActive${transitionTick > 0 ? ` enter-${navDir}` : ''}`;
    }
    if (exitingTab === tab) {
      return `tabPanel isExiting exit-${navDir}`;
    }
    return 'tabPanel';
  };

  const panelStyle = (tab: NavTab): React.CSSProperties | undefined => {
    if (exitingTab === tab) {
      return { '--exit-scroll': `${exitingScrollY}px` } as React.CSSProperties;
    }
    return undefined;
  };

  const chromeHidden = activeDetail !== null || playbackReq !== null || settingsOpen;
  const pagePushed = activeDetail !== null || settingsOpen;

  return (
    <MotionConfig reducedMotion={settings.reducedMotion ? 'always' : 'user'}>
      <MobileLiquidGlassProvider settings={settings}>
      <div className="appShell">
        <TopHeader
          hidden={chromeHidden}
          onLogoClick={handleLogoClick}
          onOpenWatchParty={() => {
            setPartyModalTarget(null);
            setPartyInviteCode(null);
            setPartyJoinOpen(true);
          }}
          onOpenSettings={() => handleOpenSettings(null)}
        />

        <div className={`appBaseLayer${pagePushed ? ' isPushed' : ''}`}>
          <main
            className={panelClass('home')}
            style={panelStyle('home')}
            aria-hidden={activeTab !== 'home'}
          >
          <HeroBanner
            items={homeData?.heroItems || []}
            savedIds={savedIds}
            autoplay={settings.heroAutoplay && activeTab === 'home' && !chromeHidden}
            onPlay={handleQuickPlay}
            onOpenDetail={openDetail}
            onToggleSave={handleToggleSave}
          />

          <div className="pageContainer">
            <AnimatePresence initial={false}>
              {continueList.length > 0 && (
                <motion.div
                  key="home-continue-wrap"
                  initial={false}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0, marginBottom: -28, overflow: 'hidden' }}
                  transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                >
                  <ContinueCarousel
                    items={continueList}
                    onResume={handleResumeProgress}
                    onRemove={handleRemoveContinue}
                    onLongPress={handleOpenPeekFromContinue}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            {homeError && (
              <div className="emptyState">
                <p style={{ color: '#ff8a93' }}>{homeError}</p>
              </div>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {homeLoading && !homeData ? (
                <motion.div
                  key="home-skeleton"
                  className="homeSkeletonRows"
                  aria-busy="true"
                  aria-label="Caricamento catalogo"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.16, ease: 'easeOut' } }}
                  transition={{ duration: 0.22 }}
                >
                  <section className="carouselSection">
                    <div className="rowHeader">
                      <div className="skeleton" style={{ height: 22, width: 158, borderRadius: 8 }} />
                    </div>
                    <div className="carouselTrack variant-ranked">
                      {Array.from({ length: 8 }).map((_, i) => (
                        <div key={i} className="rankedCard">
                          <div className="skeleton skeletonRankNum" />
                          <div className="posterCardThumb rankedPosterThumb skeleton" />
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="carouselSection">
                    <div className="rowHeader">
                      <div className="skeleton" style={{ height: 22, width: 142, borderRadius: 8 }} />
                    </div>
                    <div className="carouselTrack variant-poster">
                      {Array.from({ length: 10 }).map((_, i) => {
                        const titleW = [78, 64, 86, 70, 82, 60, 76, 88, 66, 74][i % 10];
                        return (
                          <div key={i} className="posterCard">
                            <div className="posterCardThumb skeleton" />
                            <div className="skeletonCardInfo">
                              <div className="skeleton" style={{ height: 13, width: `${titleW}%`, borderRadius: 6 }} />
                              <div className="skeleton" style={{ height: 11, width: '36%', borderRadius: 5 }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section className="carouselSection">
                    <div className="rowHeader">
                      <div className="skeleton" style={{ height: 22, width: 168, borderRadius: 8 }} />
                    </div>
                    <div className="carouselTrack variant-featured">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <div key={i} className="featuredCard">
                          <div className="featuredCardThumb skeleton" />
                        </div>
                      ))}
                    </div>
                  </section>

                  {[182, 154].map((headingW, rowIdx) => (
                    <section key={rowIdx} className="carouselSection">
                      <div className="rowHeader">
                        <div className="skeleton" style={{ height: 22, width: headingW, borderRadius: 8 }} />
                      </div>
                      <div className="carouselTrack variant-poster">
                        {Array.from({ length: 10 }).map((__, i) => {
                          const titleW = [72, 85, 62, 79, 68, 84, 74, 60, 82, 70][(i + rowIdx * 3) % 10];
                          return (
                            <div key={i} className="posterCard">
                              <div className="posterCardThumb skeleton" />
                              <div className="skeletonCardInfo">
                                <div className="skeleton" style={{ height: 13, width: `${titleW}%`, borderRadius: 6 }} />
                                <div className="skeleton" style={{ height: 11, width: '38%', borderRadius: 5 }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </motion.div>
              ) : (
                <motion.div
                  key="home-content"
                  className="homeSections"
                  style={{ display: 'flex', flexDirection: 'column', gap: 28 }}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                >
                  {homeData?.rows.map((row, idx) => (
                    <MediaCarousel
                      key={row.id}
                      title={row.id === 'trending' ? 'Top 10 di oggi' : row.title}
                      items={row.items}
                      variant={pickRowVariant(row.id, idx)}
                      showRatings={settings.showRatings}
                      onSelect={openDetail}
                      onLongPress={handleOpenPeek}
                    />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>

        {visitedTabs.news && (
          <main
            className={panelClass('news')}
            style={panelStyle('news')}
            aria-hidden={activeTab !== 'news'}
          >
            <NewReleasesView
              latestItems={latestItems}
              recentItems={recentItems}
              loading={homeLoading && !homeData}
              showRatings={settings.showRatings}
              onSelect={openDetail}
              onLongPress={handleOpenPeek}
            />
          </main>
        )}

        {visitedTabs.explore && (
          <main
            className={panelClass('explore')}
            style={panelStyle('explore')}
            aria-hidden={activeTab !== 'explore'}
          >
            <ExploreView
              genres={homeData?.genres || []}
              initialGenreId={exploreGenreId}
              initialGenreNonce={exploreGenreNonce}
              showRatings={settings.showRatings}
              onSelect={openDetail}
              onLongPress={handleOpenPeek}
            />
          </main>
        )}

        {visitedTabs.library && (
          <main
            className={panelClass('library')}
            style={panelStyle('library')}
            aria-hidden={activeTab !== 'library'}
          >
            <LibraryView
              myList={myList}
              continueList={continueList}
              favorites={favorites}
              showRatings={settings.showRatings}
              onSelect={openDetail}
              onLongPress={handleOpenPeek}
              onLongPressContinue={handleOpenPeekFromContinue}
              onResume={handleResumeProgress}
              onRemoveContinue={handleRemoveContinue}
              onRemoveSaved={handleToggleSave}
              onRemoveFavorite={handleToggleFavorite}
            />
          </main>
        )}

        {visitedTabs.search && (
          <main
            className={panelClass('search')}
            style={panelStyle('search')}
            aria-hidden={activeTab !== 'search'}
          >
            <SearchView
              genres={homeData?.genres || []}
              showRatings={settings.showRatings}
              isActive={activeTab === 'search'}
              onSelect={openDetail}
              onLongPress={handleOpenPeek}
              onExploreGenre={handleJumpToGenre}
            />
          </main>
        )}

          <div className={`appPushDim${pagePushed ? ' active' : ''}`} aria-hidden="true" />
        </div>

        <PillNavbar
          activeTab={activeTab}
          libraryCount={myList.length + favorites.length}
          hidden={chromeHidden}
          onSelect={switchTab}
        />

        <AnimatePresence>
          {activeDetail && (
            <TitleDetailPage
              key="title-detail-page"
              item={activeDetail}
              canGoBackToPrev={detailStack.length > 1}
              saved={savedIds.has(activeDetail.id)}
              favorite={favoriteIds.has(activeDetail.id)}
              showRatings={settings.showRatings}
              trailerPreview={settings.trailerPreview}
              isPlayerOpen={playbackReq !== null}
              isBlockedByOverlay={
                playbackReq !== null ||
                partyModalTarget !== null ||
                partyInviteCode !== null ||
                partyJoinOpen ||
                peekItem !== null ||
                settingsOpen
              }
              progress={getProgressForTitle(activeDetail.id, continueList)}
              episodeProgress={episodeProgress}
              onBack={popDetail}
              onToggleSave={handleToggleSave}
              onToggleFavorite={handleToggleFavorite}
              onPlay={startPlayback}
              onOpenWatchParty={(req) => {
                setPartyJoinOpen(false);
                setPartyInviteCode(null);
                setPartyModalTarget(req);
              }}
              onSelectRelated={pushRelatedDetail}
              onLongPressRelated={handleOpenPeek}
              onSelectGenre={handleJumpToGenre}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {settingsOpen && (
            <SettingsView
              key="settings-page"
              settings={settings}
              myList={myList}
              continueList={continueList}
              favorites={favorites}
              episodeProgress={episodeProgress}
              subRoute={settingsSubRoute}
              updateStatus={updateStatus}
              syncLinked={syncLinked}
              syncPairedNonce={syncPairedNonce}
              onGenerateSyncCode={handleGenerateSyncCode}
              onClaimSyncCode={handleClaimSyncCode}
              onUnlinkSync={handleUnlinkSync}
              onCheckUpdates={handleCheckUpdates}
              onOpenUpdateModal={() => setUpdateModalOpen(true)}
              onOpenSubRoute={handleOpenSettingsSubRoute}
              onBack={handleSettingsBack}
              onUpdateSettings={handleUpdateSettings}
              onClearHistory={() => {
                recordContinueClear(continueList.map((c) => c.id));
                setContinueList(clearContinueWatching());
                setEpisodeProgress(clearEpisodeProgress());
                scheduleAutoSync();
              }}
              onClearSearches={() => clearRecentSearches()}
              onImportBackup={(data) => {
                if (data.myList) {
                  const saved = setMyListAll(data.myList);
                  setMyList(saved);
                  saved.forEach((it) => recordMyListChange(it.id, true, it));
                }
                if (data.continueList) {
                  const saved = setContinueWatchingAll(data.continueList);
                  setContinueList(saved);
                  saved.forEach((it) => recordContinueChange(it.id, true, it));
                }
                if (data.favorites) {
                  const saved = setFavoritesAll(data.favorites);
                  setFavorites(saved);
                  saved.forEach((it) => recordFavoriteChange(it.id, true, it));
                }
                if (data.episodeProgress) setEpisodeProgress(setEpisodeProgressMap(data.episodeProgress));
                if (data.settings) {
                  setSettings((prev) => ({ ...prev, ...data.settings }));
                  recordSettingsChange();
                }
                scheduleAutoSync();
              }}
            />
          )}
        </AnimatePresence>

        <PeekModal
          item={peekItem}
          saved={peekItem ? savedIds.has(peekItem.id) : false}
          favorite={peekItem ? favoriteIds.has(peekItem.id) : false}
          progress={peekItem ? getProgressForTitle(peekItem.id, continueList) : undefined}
          onClose={() => setPeekItem(null)}
          onPlay={handleQuickPlay}
          onOpenDetail={(it) => {
            if (activeDetail) {
              pushRelatedDetail(it);
            } else {
              openDetail(it);
            }
          }}
          onToggleSave={handleToggleSave}
          onToggleFavorite={handleToggleFavorite}
          onRemoveContinue={handleRemoveContinue}
        />

        <WatchPartyModal
          open={partyModalTarget !== null || partyInviteCode !== null || partyJoinOpen}
          targetRequest={partyModalTarget}
          inviteCode={partyInviteCode}
          profileName={settings.profileName}
          profileNameColor={settings.profileNameColor}
          profileAvatar={settings.profileAvatar}
          defaultAllowAllControls={settings.partyDefaultAllowAll}
          onOpenProfileSettings={() => {
            setPartyModalTarget(null);
            setPartyInviteCode(null);
            setPartyJoinOpen(false);
            handleOpenSettings('profile');
          }}
          onClose={() => {
            setPartyModalTarget(null);
            setPartyInviteCode(null);
            setPartyJoinOpen(false);
          }}
          onStartParty={handleStartWatchParty}
        />

        <UpdateModal
          open={updateModalOpen}
          status={updateStatus}
          onInstall={handleInstallUpdate}
          onRequestPermission={handleRequestUpdatePermission}
          onDismiss={handleDismissUpdate}
        />

        <VideoPlayerDialog
          request={playbackReq}
          partySession={partySession}
          skipSeconds={settings.skipSeconds}
          autoNextEpisode={settings.autoNextEpisode}
          saveWatchHistory={settings.saveWatchHistory}
          fullscreenOrientation={settings.fullscreenOrientation}
          partyFloatingBubbles={settings.partyFloatingBubbles}
          partyAutoOpenChat={settings.partyAutoOpenChat}
          partySwipeHaptics={settings.partySwipeHaptics}
          partyShowAvatars={settings.partyShowAvatars}
          partyDefaultAllowAll={settings.partyDefaultAllowAll}
          profileName={settings.profileName}
          profileNameColor={settings.profileNameColor}
          profileAvatar={settings.profileAvatar}
          onClose={handleClosePlayer}
          onLeaveParty={() => setPartySession(null)}
          onStartParty={handleStartWatchParty}
          onOpenProfileSettings={() => handleOpenSettingsFromPlayer('profile')}
          onSaveProgress={handleSaveProgress}
          onChangeRequest={(next) => setPlaybackReq(next)}
        />
      </div>
      </MobileLiquidGlassProvider>
    </MotionConfig>
  );
}
