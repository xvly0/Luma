import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Hls from 'hls.js';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Film,
  Heart,
  Loader2,
  Pause,
  Plus,
  Tv,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { fetchPreviewStream, fetchSeasonEpisodes, fetchTitleDetail } from '../api';
import { isEpisodeCompleted } from '../storage';
import { PlaySolidIcon, RatingStarIcon } from './Icons';
import { LiquidButton, LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';
import { useDownloads } from './DownloadsContext';
import { DownloadRingIcon } from './DownloadRingIcon';
import { formatDownloadBytes, makeDownloadKey, type DownloadStatus } from '../utils/downloads';
import { makeLongPressProps } from '../utils/longPress';
import type {
  EpisodeItem,
  EpisodeProgressMap,
  GenreItem,
  MediaItem,
  PlaybackRequest,
  TitleDetail,
  WatchProgressItem,
} from '../types';

type DetailSectionTab = 'episodes' | 'related' | 'details';

interface TitleDetailPageProps {
  item: MediaItem;
  canGoBackToPrev?: boolean;
  saved: boolean;
  favorite: boolean;
  showRatings?: boolean;
  trailerPreview?: boolean;
  isPlayerOpen?: boolean;
  isBlockedByOverlay?: boolean;
  progress?: WatchProgressItem;
  episodeProgress?: EpisodeProgressMap;
  onBack: () => void;
  onToggleSave: (item: MediaItem) => void;
  onToggleFavorite: (item: MediaItem) => void;
  onPlay: (req: PlaybackRequest) => void;
  onOpenWatchParty?: (req: PlaybackRequest) => void;
  onSelectRelated: (item: MediaItem) => void;
  onLongPressRelated?: (item: MediaItem) => void;
  onSelectGenre: (genre: GenreItem) => void;
}

function formatDuration(mins: number): string {
  if (!mins || mins <= 0) return '';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}min`;
}

export function TitleDetailPage({
  item,
  canGoBackToPrev = false,
  saved,
  favorite,
  showRatings = true,
  trailerPreview = true,
  isPlayerOpen = false,
  isBlockedByOverlay = false,
  progress,
  episodeProgress,
  onBack,
  onToggleSave,
  onToggleFavorite,
  onPlay,
  onOpenWatchParty,
  onSelectRelated,
  onLongPressRelated,
  onSelectGenre,
}: TitleDetailPageProps) {
  const lg = useMobileLiquidGlass();
  const downloads = useDownloads();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const tabsBarRef = useRef<HTMLDivElement>(null);
  const plotTextRef = useRef<HTMLParagraphElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewHlsRef = useRef<Hls | null>(null);
  const bannerVisibleRef = useRef(true);
  const seasonReqRef = useRef(0);
  const isBlocked = isPlayerOpen || isBlockedByOverlay;
  const isPlayerOpenRef = useRef(isBlocked);
  const toastTimerRef = useRef<number | null>(null);
  const previewStopTimerRef = useRef<number | null>(null);
  const confirmDeleteTimerRef = useRef<number | null>(null);
  isPlayerOpenRef.current = isBlocked;

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const [scrolledBar, setScrolledBar] = useState(false);
  const [detail, setDetail] = useState<TitleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<DetailSectionTab>(
    item.type === 'tv' ? 'episodes' : 'related'
  );
  const [activeSeason, setActiveSeason] = useState(1);
  const [episodes, setEpisodes] = useState<EpisodeItem[]>([]);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [plotExpanded, setPlotExpanded] = useState(false);
  const [plotFullHeight, setPlotFullHeight] = useState(0);
  const [plotNeedsToggle, setPlotNeedsToggle] = useState(false);
  const [actionToast, setActionToast] = useState('');
  const [previewWanted, setPreviewWanted] = useState(false);
  const [previewStoppedByUser, setPreviewStoppedByUser] = useState(false);
  const [previewManualLoading, setPreviewManualLoading] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewMuted, setPreviewMuted] = useState(true);
  const previewMutedRef = useRef(true);
  previewMutedRef.current = previewMuted;

  const COLLAPSED_PLOT_PX = 74;

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setActionToast(msg);
    toastTimerRef.current = window.setTimeout(() => setActionToast(''), 2100);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (previewStopTimerRef.current) window.clearTimeout(previewStopTimerRef.current);
      if (confirmDeleteTimerRef.current) window.clearTimeout(confirmDeleteTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    setDetail(null);
    setEpisodes([]);
    setActiveTab(item.type === 'tv' ? 'episodes' : 'related');
    setPlotExpanded(false);
    setScrolledBar(false);
    if (previewStopTimerRef.current) {
      window.clearTimeout(previewStopTimerRef.current);
      previewStopTimerRef.current = null;
    }
    setPreviewWanted(false);
    setPreviewStoppedByUser(false);
    setPreviewManualLoading(false);
    setPreviewReady(false);
    setPreviewPlaying(false);
    setPreviewMuted(true);
    previewMutedRef.current = true;
    bannerVisibleRef.current = true;
    if (scrollerRef.current) {
      scrollerRef.current.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }

    fetchTitleDetail(item.id, item.slug, ctrl.signal)
      .then((d) => {
        setDetail(d);
        setActiveSeason(d.loadedSeasonNumber || 1);
        setEpisodes(d.episodes || []);
        const defaultTab: DetailSectionTab =
          d.type === 'tv' && d.seasons.length > 0
            ? 'episodes'
            : d.related.length > 0
              ? 'related'
              : 'details';
        setActiveTab(defaultTab);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Errore nel caricamento dei dettagli');
        setLoading(false);
      });

    return () => ctrl.abort();
  }, [item.id, item.slug]);

  useEffect(() => {
    if (isBlocked && !previewWanted) {
      setPreviewStoppedByUser(true);
    }
  }, [isBlocked, previewWanted]);

  useEffect(() => {
    if (
      !detail ||
      !detail.hasPreview ||
      !trailerPreview ||
      previewWanted ||
      previewStoppedByUser ||
      isBlocked
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (!isPlayerOpenRef.current) {
        setPreviewWanted(true);
      }
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [detail?.id, detail?.hasPreview, trailerPreview, previewWanted, previewStoppedByUser, isBlocked]);

  // Load & play StreamingCommunity trailer HLS stream inside the top banner
  useEffect(() => {
    const cleanup = () => {
      if (previewHlsRef.current) {
        previewHlsRef.current.destroy();
        previewHlsRef.current = null;
      }
      const vid = previewVideoRef.current;
      if (vid) {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      }
    };

    if (!detail || !detail.hasPreview || !previewWanted) {
      setPreviewReady(false);
      setPreviewPlaying(false);
      setPreviewManualLoading(false);
      cleanup();
      return cleanup;
    }

    let cancelled = false;
    const ctrl = new AbortController();
    let detachVidListeners: (() => void) | null = null;

    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) setPreviewManualLoading(false);
    }, 7000);

    fetchPreviewStream(detail.id, detail.slug, ctrl.signal)
      .then((res) => {
        if (cancelled || !res.hlsUrl) {
          setPreviewManualLoading(false);
          return;
        }
        const vid = previewVideoRef.current;
        if (!vid) {
          setPreviewManualLoading(false);
          return;
        }

        const startMuted = previewMutedRef.current;
        vid.muted = startMuted;
        vid.defaultMuted = startMuted;
        vid.autoplay = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('webkit-playsinline', '');
        if (startMuted) {
          vid.setAttribute('muted', '');
        } else {
          vid.removeAttribute('muted');
        }

        const tryPlay = () => {
          if (cancelled || isPlayerOpenRef.current || !bannerVisibleRef.current) return;
          if (!vid.paused) return;
          const p = vid.play();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {
              if (!vid.muted) {
                vid.muted = true;
                vid.setAttribute('muted', '');
                previewMutedRef.current = true;
                setPreviewMuted(true);
                vid.play().catch(() => setPreviewManualLoading(false));
              } else {
                setPreviewManualLoading(false);
              }
            });
          }
        };

        const onCanPlay = () => tryPlay();
        vid.addEventListener('canplay', onCanPlay);
        vid.addEventListener('loadeddata', onCanPlay);
        detachVidListeners = () => {
          vid.removeEventListener('canplay', onCanPlay);
          vid.removeEventListener('loadeddata', onCanPlay);
        };

        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            autoStartLoad: true,
            capLevelToPlayerSize: true,
            startLevel: -1,
            maxBufferLength: 10,
            maxMaxBufferLength: 20,
          });
          previewHlsRef.current = hls;
          hls.loadSource(res.hlsUrl);
          hls.attachMedia(vid);
          hls.on(Hls.Events.MANIFEST_PARSED, tryPlay);
          hls.on(Hls.Events.FRAG_BUFFERED, tryPlay);
          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (data.fatal) {
              setPreviewReady(false);
              setPreviewPlaying(false);
              setPreviewManualLoading(false);
              hls.destroy();
              if (previewHlsRef.current === hls) previewHlsRef.current = null;
            }
          });
        } else if (vid.canPlayType('application/vnd.apple.mpegurl')) {
          vid.src = res.hlsUrl;
          vid.addEventListener('loadedmetadata', tryPlay, { once: true });
          vid.load();
        } else {
          setPreviewManualLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewManualLoading(false);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
      if (detachVidListeners) detachVidListeners();
      ctrl.abort();
      cleanup();
    };
  }, [detail?.id, detail?.slug, detail?.hasPreview, previewWanted]);

  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid) return;
    vid.muted = previewMuted;
    if (!previewMuted && vid.paused && previewReady && !isBlocked && bannerVisibleRef.current) {
      vid.play().catch(() => {});
    }
  }, [previewMuted, previewReady, isBlocked]);

  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid || !previewReady) return;
    if (isBlocked) {
      vid.pause();
    } else if (bannerVisibleRef.current && !document.hidden) {
      vid.play().catch(() => {});
    }
  }, [isBlocked, previewReady]);

  useEffect(() => {
    const onVis = () => {
      const vid = previewVideoRef.current;
      if (!vid || !previewReady) return;
      if (document.hidden) {
        vid.pause();
      } else if (!isPlayerOpenRef.current && bannerVisibleRef.current) {
        vid.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [previewReady]);

  const handleSelectSeason = (seasonNum: number) => {
    if (!detail || seasonNum === activeSeason) return;
    if (!previewWanted) setPreviewStoppedByUser(true);
    const reqId = ++seasonReqRef.current;
    setActiveSeason(seasonNum);
    setLoadingSeason(true);
    fetchSeasonEpisodes(detail.id, detail.slug, seasonNum)
      .then((res) => {
        if (seasonReqRef.current !== reqId) return;
        setEpisodes(res.episodes || []);
        setLoadingSeason(false);
      })
      .catch(() => {
        if (seasonReqRef.current !== reqId) return;
        setLoadingSeason(false);
      });
  };

  const isProgressCompleted = Boolean(
    progress &&
      progress.type === 'tv' &&
      progress.duration > 0 &&
      isEpisodeCompleted(progress.currentTime, progress.duration)
  );

  const nextEpAfterCompleted = (() => {
    if (!isProgressCompleted || !progress?.episodeId || episodes.length === 0) return null;
    const idx = episodes.findIndex((e) => e.id === progress.episodeId);
    if (idx >= 0 && idx + 1 < episodes.length) return episodes[idx + 1];
    return null;
  })();

  const buildPrimaryPlaybackRequest = (): PlaybackRequest | null => {
    const src = detail || item;
    if (src.type === 'tv') {
      if (nextEpAfterCompleted) {
        return {
          titleId: src.id,
          slug: src.slug,
          titleName: src.name,
          type: 'tv',
          cover: nextEpAfterCompleted.cover || src.cover || src.backdrop,
          year: src.year,
          seasonNumber: activeSeason,
          episode: nextEpAfterCompleted,
          episodes,
          resumeAt: 0,
        };
      }
      const targetEp =
        (progress?.episodeId && episodes.find((e) => e.id === progress.episodeId)) || episodes[0];
      if (!targetEp) return null;
      const savedEntry = episodeProgress?.[`${src.id}:${targetEp.id}`];
      const resumeSecs =
        savedEntry && !savedEntry.completed && savedEntry.currentTime > 5
          ? savedEntry.currentTime
          : progress?.episodeId === targetEp.id && !isProgressCompleted
            ? progress.currentTime
            : 0;
      return {
        titleId: src.id,
        slug: src.slug,
        titleName: src.name,
        type: 'tv',
        cover: src.cover || src.backdrop,
        year: src.year,
        seasonNumber: activeSeason,
        episode: targetEp,
        episodes,
        resumeAt: resumeSecs,
      };
    }

    return {
      titleId: src.id,
      slug: src.slug,
      titleName: src.name,
      type: 'movie',
      cover: src.cover || src.backdrop,
      year: src.year,
      resumeAt: progress?.currentTime || 0,
    };
  };

  const handlePlayPrimary = () => {
    if (!previewWanted) setPreviewStoppedByUser(true);
    const req = buildPrimaryPlaybackRequest();
    if (req) onPlay(req);
  };

  const handleOpenWatchPartyClick = () => {
    if (!onOpenWatchParty) return;
    if (!previewWanted) setPreviewStoppedByUser(true);
    const req = buildPrimaryPlaybackRequest();
    if (req) onOpenWatchParty(req);
  };

  const handlePlayEpisode = (ep: EpisodeItem) => {
    if (!previewWanted) setPreviewStoppedByUser(true);
    const src = detail || item;
    const savedEntry = episodeProgress?.[`${src.id}:${ep.id}`];
    const epResume =
      savedEntry && !savedEntry.completed && savedEntry.currentTime > 5
        ? savedEntry.currentTime
        : progress?.episodeId === ep.id && !isProgressCompleted
          ? progress.currentTime
          : 0;
    onPlay({
      titleId: src.id,
      slug: src.slug,
      titleName: src.name,
      type: 'tv',
      cover: ep.cover || src.cover || src.backdrop,
      year: src.year,
      seasonNumber: activeSeason,
      episode: ep,
      episodes,
      resumeAt: epResume,
    });
  };

  const handleToggleTrailer = () => {
    if (!detail?.hasPreview) {
      showToast('Trailer non disponibile');
      return;
    }

    const top = scrollerRef.current?.scrollTop ?? 0;

    if (previewWanted && previewPlaying && top <= 40) {
      if (previewStopTimerRef.current) {
        window.clearTimeout(previewStopTimerRef.current);
      }
      previewVideoRef.current?.pause();
      setPreviewStoppedByUser(true);
      setPreviewReady(false);
      setPreviewPlaying(false);
      setPreviewManualLoading(false);
      setPreviewMuted(true);
      previewMutedRef.current = true;
      // Delay tearing down <video> source until the 0.72s opacity fade completes so WebView never flashes a poster frame.
      previewStopTimerRef.current = window.setTimeout(() => {
        previewStopTimerRef.current = null;
        setPreviewWanted(false);
      }, 760);
      return;
    }

    if (previewStopTimerRef.current) {
      window.clearTimeout(previewStopTimerRef.current);
      previewStopTimerRef.current = null;
    }
    setPreviewStoppedByUser(false);
    bannerVisibleRef.current = true;
    setPreviewMuted(false);
    previewMutedRef.current = false;

    if (top > 10 && scrollerRef.current) {
      scrollerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }

    if (previewWanted) {
      const vid = previewVideoRef.current;
      if (vid) {
        vid.muted = false;
        vid.removeAttribute('muted');
        if (vid.paused) {
          setPreviewManualLoading(true);
          vid.play().catch(() => {
            vid.muted = true;
            vid.setAttribute('muted', '');
            previewMutedRef.current = true;
            setPreviewMuted(true);
            vid.play().catch(() => setPreviewManualLoading(false));
          });
        }
      }
    } else {
      setPreviewManualLoading(true);
      setPreviewWanted(true);
    }
  };

  const handleToggleFavoriteClick = () => {
    const nextFav = !favorite;
    onToggleFavorite({
      ...item,
      name: detail?.name || item.name,
      poster: detail?.poster || item.poster,
      cover: detail?.cover || item.cover,
      backdrop: detail?.backdrop || item.backdrop,
      year: detail?.year || item.year,
      score: detail?.score || item.score,
    });
    showToast(nextFav ? 'Aggiunto ai preferiti' : 'Rimosso dai preferiti');
  };

  const shown = detail || item;
  const backdropImg = detail?.backdrop || item.backdrop || detail?.cover || item.cover || item.poster;
  const posterImg = detail?.poster || item.poster || detail?.cover || item.cover;

  const progressPct =
    progress && progress.duration > 0 && progress.currentTime > 30 && !isProgressCompleted
      ? Math.min(99, Math.max(1, Math.round((progress.currentTime / progress.duration) * 100)))
      : 0;

  const remainingMins =
    progress && progress.duration > 0 && progress.currentTime > 30 && !isProgressCompleted
      ? Math.max(1, Math.round((progress.duration - progress.currentTime) / 60))
      : 0;

  const remainingLabel = remainingMins > 0 ? `${formatDuration(remainingMins)} rimanenti` : '';

  const resumeCaption = nextEpAfterCompleted
    ? `Prossimo episodio · ${nextEpAfterCompleted.name}`
    : progressPct > 0
      ? shown.type === 'tv' && progress?.episodeName
        ? `${progress.episodeName} · ${remainingLabel}`
        : remainingLabel
      : '';

  const primaryBtnText = nextEpAfterCompleted
    ? `Guarda · S${activeSeason} E${nextEpAfterCompleted.number}`
    : progressPct > 0
      ? shown.type === 'tv' && progress?.seasonNumber && progress?.episodeNumber
        ? `Riprendi · S${progress.seasonNumber} E${progress.episodeNumber}`
        : 'Riprendi visione'
      : shown.type === 'tv'
        ? `Guarda · S${activeSeason} E1`
        : 'Riproduci film';

  const plotText = detail?.plot || item.plot || '';

  const measurePlotNode = useCallback((el: HTMLParagraphElement | null) => {
    plotTextRef.current = el;
    if (!el) {
      setPlotNeedsToggle(false);
      setPlotFullHeight(0);
      return;
    }
    const h = el.scrollHeight;
    setPlotFullHeight(h);
    setPlotNeedsToggle(h > COLLAPSED_PLOT_PX + 10);
  }, []);

  useLayoutEffect(() => {
    const el = plotTextRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.scrollHeight;
      setPlotFullHeight(h);
      setPlotNeedsToggle(h > COLLAPSED_PLOT_PX + 10);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [plotText, detail?.id]);

  const totalSeasonMins = episodes.reduce((acc, e) => acc + (e.duration || 0), 0);

  const armConfirmDelete = (key: string, label: string) => {
    setConfirmDeleteKey(key);
    showToast(label);
    if (confirmDeleteTimerRef.current) window.clearTimeout(confirmDeleteTimerRef.current);
    confirmDeleteTimerRef.current = window.setTimeout(() => {
      setConfirmDeleteKey((cur) => (cur === key ? null : cur));
    }, 3500);
  };

  const movieDl = shown.type !== 'tv' ? downloads.getItem(shown.id, null) : undefined;
  const seasonDlItems =
    shown.type === 'tv' ? episodes.map((ep) => downloads.getItem(shown.id, ep.id)) : [];
  const seasonCompletedCount = seasonDlItems.filter((d) => d?.status === 'completed').length;
  const seasonActiveItems = seasonDlItems.filter(
    (d): d is NonNullable<typeof d> =>
      Boolean(d && (d.status === 'queued' || d.status === 'resolving' || d.status === 'downloading'))
  );
  const seasonErrorCount = seasonDlItems.filter((d) => d?.status === 'error').length;
  const seasonTotalEps = episodes.length;
  const seasonAllCompleted = seasonTotalEps > 0 && seasonCompletedCount === seasonTotalEps;
  const seasonAnyActive = seasonActiveItems.length > 0;
  const seasonOverallProgress =
    seasonTotalEps > 0
      ? seasonDlItems.reduce(
          (sum, d) => sum + (d?.status === 'completed' ? 100 : (d?.progress ?? 0)),
          0
        ) / seasonTotalEps
      : 0;
  const seasonTotalBytes = seasonDlItems.reduce((sum, d) => sum + (d?.bytesDownloaded ?? 0), 0);
  const hasMultiSeasons = (detail?.seasons.length ?? 0) > 1;
  const seriesConfirmKey = `series_${shown.id}_s${activeSeason}`;

  const primaryDlStatus: DownloadStatus | 'idle' =
    shown.type !== 'tv'
      ? (movieDl?.status ?? 'idle')
      : seasonAnyActive
        ? seasonActiveItems.some((d) => d.status === 'downloading')
          ? 'downloading'
          : 'resolving'
        : seasonAllCompleted
          ? 'completed'
          : seasonErrorCount > 0 && seasonCompletedCount === 0
            ? 'error'
            : 'idle';

  const primaryDlProgress =
    shown.type !== 'tv' ? (movieDl?.progress ?? 0) : seasonOverallProgress;

  const primaryDlLabel = (() => {
    if (shown.type !== 'tv') {
      if (!movieDl) return 'Scarica';
      const sz = formatDownloadBytes(movieDl.bytesDownloaded);
      if (movieDl.status === 'queued') return 'In coda…';
      if (movieDl.status === 'resolving') return 'Preparazione…';
      if (movieDl.status === 'downloading') {
        return `Download · ${Math.round(movieDl.progress)}%${sz ? ` (${sz})` : ''}`;
      }
      if (movieDl.status === 'completed') {
        return confirmDeleteKey === movieDl.key
          ? 'Tocca di nuovo per eliminare'
          : `Scaricato${sz ? ` · ${sz}` : ''}`;
      }
      return 'Errore download · Riprova';
    }
    if (seasonAnyActive) {
      return `${seasonCompletedCount}/${seasonTotalEps} · ${Math.round(seasonOverallProgress)}%`;
    }
    if (seasonAllCompleted) {
      const sz = formatDownloadBytes(seasonTotalBytes);
      return confirmDeleteKey === seriesConfirmKey
        ? 'Elimina?'
        : `Scaricata${sz ? ` · ${sz}` : ''}`;
    }
    if (seasonErrorCount > 0 && seasonCompletedCount === 0) {
      return 'Riprova';
    }
    if (seasonCompletedCount > 0 && seasonTotalEps > 0) {
      return `Scarica (${seasonCompletedCount}/${seasonTotalEps})`;
    }
    return 'Scarica stagione';
  })();

  const handlePrimaryDownloadClick = async () => {
    if (shown.type !== 'tv') {
      if (
        movieDl &&
        (movieDl.status === 'queued' ||
          movieDl.status === 'resolving' ||
          movieDl.status === 'downloading')
      ) {
        await downloads.cancelDownload(movieDl.key);
        showToast('Download annullato');
        return;
      }
      if (movieDl && movieDl.status === 'completed') {
        if (confirmDeleteKey === movieDl.key) {
          setConfirmDeleteKey(null);
          await downloads.deleteDownload(movieDl.key);
          showToast('Download eliminato');
        } else {
          armConfirmDelete(movieDl.key, 'Tocca di nuovo per eliminare il download');
        }
        return;
      }
      await downloads.startDownload({
        titleId: shown.id,
        slug: shown.slug,
        titleName: shown.name,
        type: 'movie',
        cover: shown.cover || shown.poster || shown.backdrop || '',
        year: shown.year || '',
      });
      showToast('Download avviato');
      return;
    }

    if (episodes.length === 0) return;
    if (seasonAnyActive) {
      await Promise.all(seasonActiveItems.map((d) => downloads.cancelDownload(d.key)));
      showToast('Download stagione annullati');
      return;
    }
    if (seasonAllCompleted) {
      if (confirmDeleteKey === seriesConfirmKey) {
        setConfirmDeleteKey(null);
        await Promise.all(
          episodes.map((ep) => downloads.deleteDownload(makeDownloadKey(shown.id, ep.id)))
        );
        showToast('Download stagione eliminati');
      } else {
        armConfirmDelete(
          seriesConfirmKey,
          'Tocca di nuovo per eliminare i download della stagione'
        );
      }
      return;
    }
    const toQueue = episodes.filter((ep) => {
      const existing = downloads.getItem(shown.id, ep.id);
      return !existing || existing.status === 'error';
    });
    if (toQueue.length === 0) return;
    await downloads.startBatchDownloads(
      toQueue.map((ep) => ({
        titleId: shown.id,
        slug: shown.slug,
        titleName: shown.name,
        type: 'tv' as const,
        cover: ep.cover || shown.cover || shown.poster || shown.backdrop || '',
        year: shown.year || '',
        seasonNumber: activeSeason,
        episodeId: ep.id,
        episodeNumber: ep.number,
        episodeName: ep.name,
      }))
    );
    showToast(
      `Download avviato per ${toQueue.length} ${toQueue.length === 1 ? 'episodio' : 'episodi'}`
    );
  };

  const handleEpisodeDownloadClick = async (ep: EpisodeItem) => {
    const existing = downloads.getItem(shown.id, ep.id);
    if (
      existing &&
      (existing.status === 'queued' ||
        existing.status === 'resolving' ||
        existing.status === 'downloading')
    ) {
      await downloads.cancelDownload(existing.key);
      showToast(`Download S${activeSeason} E${ep.number} annullato`);
      return;
    }
    if (existing && existing.status === 'completed') {
      if (confirmDeleteKey === existing.key) {
        setConfirmDeleteKey(null);
        await downloads.deleteDownload(existing.key);
        showToast(`Download S${activeSeason} E${ep.number} eliminato`);
      } else {
        armConfirmDelete(existing.key, 'Tocca di nuovo per eliminare il download');
      }
      return;
    }
    await downloads.startDownload({
      titleId: shown.id,
      slug: shown.slug,
      titleName: shown.name,
      type: 'tv',
      cover: ep.cover || shown.cover || shown.poster || shown.backdrop || '',
      year: shown.year || '',
      seasonNumber: activeSeason,
      episodeId: ep.id,
      episodeNumber: ep.number,
      episodeName: ep.name,
    });
    showToast(`Download S${activeSeason} E${ep.number} avviato`);
  };

  const hasEpisodesTab = Boolean(detail && detail.type === 'tv' && detail.seasons.length > 0);
  const hasRelatedTab = Boolean(detail && detail.related.length > 0);
  const availableTabs: Array<{ id: DetailSectionTab; label: string }> = detail
    ? [
        ...(hasEpisodesTab ? [{ id: 'episodes' as const, label: 'Episodi' }] : []),
        ...(hasRelatedTab ? [{ id: 'related' as const, label: 'Simili' }] : []),
        { id: 'details' as const, label: 'Dettagli' },
      ]
    : [];

  const effectiveTab: DetailSectionTab = availableTabs.some((t) => t.id === activeTab)
    ? activeTab
    : (availableTabs[0]?.id ?? 'details');

  const handleOpenDetailsFromMini = () => {
    setActiveTab('details');
    const scroller = scrollerRef.current;
    const tabsEl = tabsBarRef.current;
    if (scroller && tabsEl) {
      const rect = tabsEl.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.68) {
        scroller.scrollBy({ top: Math.round(rect.top - window.innerHeight * 0.34), behavior: 'smooth' });
      }
    }
  };

  return (
    <motion.div
      className="detailPageOverlay slidePushPage"
      role="region"
      aria-label={`Dettagli ${shown.name}`}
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
      <header className={`detailTopBar${scrolledBar ? ' scrolled' : ''}`}>
        {lg.enabled ? (
          <LiquidButton
            shape="circle"
            size="sm"
            variant={scrolledBar ? 'regular' : 'clear'}
            theme="dark"
            blur={scrolledBar ? lg.blur : Math.min(2, lg.blur)}
            refractionHeight={10}
            refractionAmount={Math.min(22, lg.refraction)}
            surfaceColor={lg.controlSurface}
            chromaticAberration={lg.chromatic ? 0.45 : 0}
            className="lumaDetailBarGlassBtn"
            onClick={onBack}
            aria-label={canGoBackToPrev ? 'Torna al titolo precedente' : 'Indietro'}
            icon={<ChevronLeft size={23} strokeWidth={2.2} className="iosBackChevron" />}
          />
        ) : (
          <button
            type="button"
            className="detailBarBtn tapScaleBtn"
            onClick={onBack}
            aria-label={canGoBackToPrev ? 'Torna al titolo precedente' : 'Indietro'}
          >
            <ChevronLeft size={23} strokeWidth={2.2} className="iosBackChevron" />
          </button>
        )}

        <motion.span
          className="detailBarTitle"
          initial={false}
          animate={{ opacity: scrolledBar ? 1 : 0, y: scrolledBar ? 0 : 5 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        >
          {shown.name}
        </motion.span>

        {lg.enabled ? (
          <motion.div
            initial={false}
            animate={{
              opacity: scrolledBar ? 1 : 0,
              scale: scrolledBar ? 1 : 0.88,
            }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            style={{ pointerEvents: scrolledBar ? 'auto' : 'none', flexShrink: 0 }}
          >
            <LiquidButton
              shape="circle"
              size="sm"
              variant={saved ? 'tinted' : 'regular'}
              tint={saved ? lg.savedTint : undefined}
              theme="dark"
              blur={saved ? Math.max(1.5, lg.blur * 0.6) : lg.blur}
              refractionHeight={10}
              refractionAmount={Math.min(22, lg.refraction)}
              surfaceColor={saved ? undefined : lg.controlSurface}
              chromaticAberration={lg.chromatic ? 0.45 : 0}
              className="lumaDetailBarGlassBtn"
              onClick={() => onToggleSave(item)}
              aria-label={saved ? 'Rimuovi dalla tua lista' : 'Aggiungi alla tua lista'}
              icon={
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={saved ? 'saved' : 'unsaved'}
                    initial={{ scale: 0.5, opacity: 0, rotate: -25 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={{ scale: 0.5, opacity: 0, rotate: 25 }}
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    style={{ display: 'inline-flex' }}
                  >
                    {saved ? <Check size={19} /> : <Plus size={19} />}
                  </motion.span>
                </AnimatePresence>
              }
            />
          </motion.div>
        ) : (
          <motion.button
            type="button"
            className={`detailBarBtn tapScaleBtn${saved ? ' saved' : ''}`}
            onClick={() => onToggleSave(item)}
            aria-label={saved ? 'Rimuovi dalla tua lista' : 'Aggiungi alla tua lista'}
            initial={false}
            animate={{
              opacity: scrolledBar ? 1 : 0,
              scale: scrolledBar ? 1 : 0.88,
            }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            style={{ pointerEvents: scrolledBar ? 'auto' : 'none' }}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={saved ? 'saved' : 'unsaved'}
                initial={{ scale: 0.5, opacity: 0, rotate: -25 }}
                animate={{ scale: 1, opacity: 1, rotate: 0 }}
                exit={{ scale: 0.5, opacity: 0, rotate: 25 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                style={{ display: 'inline-flex' }}
              >
                {saved ? <Check size={19} /> : <Plus size={19} />}
              </motion.span>
            </AnimatePresence>
          </motion.button>
        )}
      </header>

      <div
        ref={scrollerRef}
        className="detailScroller"
        onScroll={(e) => {
          const top = e.currentTarget.scrollTop;
          const nextScrolled = top > 210;
          if (nextScrolled !== scrolledBar) setScrolledBar(nextScrolled);

          const wasVisible = bannerVisibleRef.current;
          const nowVisible = top <= 220;
          bannerVisibleRef.current = nowVisible;
          const vid = previewVideoRef.current;
          if (vid && previewReady) {
            if (!nowVisible && wasVisible) {
              vid.pause();
            } else if (nowVisible && !wasVisible && !isPlayerOpenRef.current) {
              vid.play().catch(() => {});
            }
          }
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.article
            key={item.id}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className={`detailBackdropBanner${previewReady ? ' isPreviewLive' : ''}`}>
              {backdropImg && (
                <img src={backdropImg} alt="" className="detailBackdropBannerImg" />
              )}
              <video
                ref={previewVideoRef}
                className={`detailPreviewVideo${previewReady ? ' visible' : ''}`}
                poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
                muted={previewMuted}
                autoPlay
                playsInline
                loop
                preload="auto"
                disablePictureInPicture
                onPlaying={() => {
                  setPreviewReady(true);
                  setPreviewPlaying(true);
                  setPreviewManualLoading(false);
                }}
                onPause={() => {
                  setPreviewPlaying(false);
                }}
                onError={() => {
                  setPreviewReady(false);
                  setPreviewPlaying(false);
                  setPreviewManualLoading(false);
                }}
              />
              <div className="detailBackdropBannerScrim" />

              <AnimatePresence>
                {previewReady && (
                  <motion.div
                    key="preview-hud"
                    className="detailPreviewHud"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {lg.enabled ? (
                      <>
                        <LiquidGlassSurface
                          variant="clear"
                          theme="dark"
                          shape="capsule"
                          blur={1}
                          refractionHeight={8}
                          refractionAmount={14}
                          className="lumaPreviewGlassBadge"
                        >
                          Anteprima
                        </LiquidGlassSurface>

                        <LiquidButton
                          shape="circle"
                          size="sm"
                          variant={!previewMuted ? 'tinted' : 'clear'}
                          tint={!previewMuted ? lg.amberTint : undefined}
                          theme="dark"
                          blur={1.5}
                          refractionHeight={8}
                          refractionAmount={14}
                          className="lumaPreviewMuteGlassBtn"
                          aria-label={previewMuted ? 'Attiva audio anteprima' : 'Disattiva audio anteprima'}
                          title={previewMuted ? 'Attiva audio' : 'Disattiva audio'}
                          onClick={() => setPreviewMuted((m) => !m)}
                          icon={previewMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                        />
                      </>
                    ) : (
                      <>
                        <span className="detailPreviewBadge">Anteprima</span>

                        <button
                          type="button"
                          className={`detailPreviewMuteBtn tapScaleBtn${!previewMuted ? ' unmuted' : ''}`}
                          aria-label={previewMuted ? 'Attiva audio anteprima' : 'Disattiva audio anteprima'}
                          title={previewMuted ? 'Attiva audio' : 'Disattiva audio'}
                          onClick={() => setPreviewMuted((m) => !m)}
                        >
                          {previewMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                        </button>
                      </>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="detailPageBody">
              <div className="detailIdentityRow">
                {posterImg && (
                  <div className="detailFloatingPoster">
                    <img src={posterImg} alt={shown.name} />
                  </div>
                )}

                <div className="detailIdentityInfo">
                  <div className="detailChipRow">
                    <div className="detailTypeChip">
                      {shown.type === 'tv' ? <Tv size={11.5} /> : <Film size={11.5} />}
                      <span>{shown.type === 'tv' ? 'Serie TV' : 'Film'}</span>
                    </div>
                    <AnimatePresence initial={false}>
                      {favorite && (
                        <motion.div
                          key="fav-heart-chip"
                          className="detailFavoriteHeartChip"
                          aria-label="Nei preferiti"
                          initial={{ opacity: 0, scale: 0.4, x: -6 }}
                          animate={{ opacity: 1, scale: 1, x: 0 }}
                          exit={{ opacity: 0, scale: 0.4, x: -6 }}
                          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                        >
                          <Heart size={12} fill="currentColor" strokeWidth={2.2} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <h1 className="detailPageTitle">{shown.name}</h1>

                  <div className="detailPageMeta">
                    {shown.year && <span>{shown.year}</span>}
                    {detail?.runtime ? <span>{formatDuration(detail.runtime)}</span> : null}
                    {detail?.seasons && detail.seasons.length > 0 && (
                      <span>
                        {detail.seasons.length === 1
                          ? '1 stagione'
                          : `${detail.seasons.length} stagioni`}
                      </span>
                    )}
                    {shown.score && (
                      <>
                        {(shown.year ||
                          Boolean(detail?.runtime) ||
                          Boolean(detail?.seasons && detail.seasons.length > 0)) && (
                          <span className="detailMetaSep" aria-hidden="true">
                            •
                          </span>
                        )}
                        <span className="detailScoreChip">
                          <RatingStarIcon size={12} />
                          <span>{shown.score}</span>
                        </span>
                      </>
                    )}
                  </div>

                  {(detail?.age || detail?.quality) && (
                    <div className="detailSpecBadges">
                      {detail?.age ? <span className="detailMetaBox">{detail.age}+</span> : null}
                      {detail?.quality && <span className="detailMetaBox">{detail.quality}</span>}
                    </div>
                  )}
                </div>
              </div>

              <div className="detailCtaGroup">
                <div className={`detailPrimaryRow${lg.enabled ? ' isLiquidGlass' : ''}`}>
                  {lg.enabled ? (
                    <>
                      <LiquidButton
                        variant="tinted"
                        tint={lg.primaryTint}
                        theme="dark"
                        shape="rounded-rect"
                        cornerRadius={20}
                        size="lg"
                        blur={0}
                        refractionHeight={0}
                        refractionAmount={0}
                        vibrancy={false}
                        highlight={{ style: 'default', width: 0.6, blurRadius: 0.25, alpha: 0.34, angle: 45, falloff: 1.2 }}
                        disableSvgFilter
                        className="lumaDetailPlayBtn"
                        style={{ color: lg.primaryTintText }}
                        onClick={handlePlayPrimary}
                        disabled={shown.type === 'tv' && loading && episodes.length === 0}
                        icon={<PlaySolidIcon size={20} />}
                      >
                        <span>{primaryBtnText}</span>
                      </LiquidButton>

                      {shown.type !== 'tv' && (
                        <LiquidButton
                          variant={primaryDlStatus === 'completed' ? 'tinted' : 'regular'}
                          tint={primaryDlStatus === 'completed' ? 'rgba(16, 185, 129, 0.24)' : undefined}
                          theme="dark"
                          shape="rounded-rect"
                          cornerRadius={20}
                          size="lg"
                          blur={0}
                          refractionHeight={0}
                          refractionAmount={0}
                          vibrancy={false}
                          surfaceColor={
                            primaryDlStatus === 'completed'
                              ? 'rgba(16, 185, 129, 0.14)'
                              : `rgba(255, 255, 255, ${Math.max(0.08, lg.surfaceOpacity * 0.85).toFixed(3)})`
                          }
                          highlight={{
                            style: 'default',
                            width: 0.6,
                            blurRadius: 0.25,
                            alpha: primaryDlStatus === 'completed' ? 0.34 : 0.28,
                            angle: 45,
                            falloff: 1.2,
                          }}
                          disableSvgFilter
                          interactive={false}
                          interactiveHighlight={false}
                          className={`lumaDetailPartyBtn lumaDetailDlBtn${
                            primaryDlStatus === 'completed' ? ' isCompleted' : ''
                          }`}
                          onClick={handlePrimaryDownloadClick}
                          aria-label={primaryDlLabel}
                          title={primaryDlLabel}
                          icon={
                            <DownloadRingIcon
                              status={primaryDlStatus}
                              progress={primaryDlProgress}
                              size={22}
                              hideIdleRing
                            />
                          }
                        />
                      )}

                      {onOpenWatchParty && (
                        <LiquidButton
                          variant="regular"
                          theme="dark"
                          shape="rounded-rect"
                          cornerRadius={20}
                          size="lg"
                          blur={0}
                          refractionHeight={0}
                          refractionAmount={0}
                          vibrancy={false}
                          surfaceColor={`rgba(255, 255, 255, ${Math.max(0.08, lg.surfaceOpacity * 0.85).toFixed(3)})`}
                          highlight={{ style: 'default', width: 0.6, blurRadius: 0.25, alpha: 0.28, angle: 45, falloff: 1.2 }}
                          disableSvgFilter
                          className="lumaDetailPartyBtn"
                          onClick={handleOpenWatchPartyClick}
                          disabled={shown.type === 'tv' && loading && episodes.length === 0}
                          aria-label="Avvia o unisciti a un Watch Party"
                          title="Watch Party"
                          icon={<Users size={21} strokeWidth={2.05} />}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btnPrimaryWhite detailMainPlayBtn tapScaleBtn"
                        onClick={handlePlayPrimary}
                        disabled={shown.type === 'tv' && loading && episodes.length === 0}
                      >
                        <PlaySolidIcon size={21} />
                        <span>{primaryBtnText}</span>
                      </button>

                      {shown.type !== 'tv' && (
                        <button
                          type="button"
                          className={`detailPartyBtn detailDownloadIconBtn${
                            primaryDlStatus === 'completed' ? ' isCompleted' : ''
                          }`}
                          onClick={handlePrimaryDownloadClick}
                          aria-label={primaryDlLabel}
                          title={primaryDlLabel}
                        >
                          <DownloadRingIcon
                            status={primaryDlStatus}
                            progress={primaryDlProgress}
                            size={22}
                            hideIdleRing
                          />
                        </button>
                      )}

                      {onOpenWatchParty && (
                        <button
                          type="button"
                          className="detailPartyBtn tapScaleBtn"
                          onClick={handleOpenWatchPartyClick}
                          disabled={shown.type === 'tv' && loading && episodes.length === 0}
                          aria-label="Avvia o unisciti a un Watch Party"
                          title="Watch Party"
                        >
                          <Users size={21} strokeWidth={2.05} />
                        </button>
                      )}
                    </>
                  )}
                </div>

                {resumeCaption && <p className="detailResumeCaption">{resumeCaption}</p>}

                {shown.type !== 'tv' && movieDl && (
                  <p
                    className={`detailDownloadCaption${
                      movieDl.status === 'completed'
                        ? ' isCompleted'
                        : movieDl.status === 'error'
                          ? ' isError'
                          : ''
                    }`}
                  >
                    {movieDl.status === 'error' && movieDl.error
                      ? movieDl.error
                      : primaryDlLabel}
                  </p>
                )}

                <div className={`detailActionGrid${lg.enabled ? ' isLiquidGlass' : ''}`}>
                  {lg.enabled ? (
                    <>
                      <LiquidGlassSurface
                        as="button"
                        variant={saved ? 'tinted' : 'regular'}
                        tint={saved ? lg.savedTint : undefined}
                        theme="dark"
                        shape="rounded-rect"
                        cornerRadius={22}
                        blur={0}
                        refractionHeight={0}
                        refractionAmount={0}
                        vibrancy={false}
                        surfaceColor={
                          saved
                            ? 'rgba(255, 255, 255, 0.06)'
                            : `rgba(255, 255, 255, ${Math.max(0.065, lg.surfaceOpacity * 0.72).toFixed(3)})`
                        }
                        highlight={{
                          style: 'default',
                          width: 0.6,
                          blurRadius: 0.25,
                          alpha: saved ? 0.34 : 0.24,
                          angle: 45,
                          falloff: 1.25,
                        }}
                        disableSvgFilter
                        interactive
                        interactiveHighlight
                        className={`lumaDetailActionGlassTile${saved ? ' isSaved' : ''}`}
                        onClick={() => onToggleSave(item)}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={saved ? 'in-list' : 'add-list'}
                              initial={{ scale: 0.72, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.72, opacity: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              {saved ? <Check size={22} strokeWidth={2.3} /> : <Plus size={22} strokeWidth={2.1} />}
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">{saved ? 'In lista' : 'La mia lista'}</span>
                      </LiquidGlassSurface>

                      <LiquidGlassSurface
                        as="button"
                        variant={previewPlaying ? 'tinted' : 'regular'}
                        tint={previewPlaying ? lg.amberTint : undefined}
                        theme="dark"
                        shape="rounded-rect"
                        cornerRadius={22}
                        blur={0}
                        refractionHeight={0}
                        refractionAmount={0}
                        vibrancy={false}
                        surfaceColor={
                          previewPlaying
                            ? 'rgba(255, 255, 255, 0.06)'
                            : `rgba(255, 255, 255, ${Math.max(0.065, lg.surfaceOpacity * 0.72).toFixed(3)})`
                        }
                        highlight={{
                          style: 'default',
                          width: 0.6,
                          blurRadius: 0.25,
                          alpha: previewPlaying ? 0.34 : 0.24,
                          angle: 45,
                          falloff: 1.25,
                        }}
                        disableSvgFilter
                        interactive={!(!loading && !detail?.hasPreview)}
                        interactiveHighlight={!(!loading && !detail?.hasPreview)}
                        className={`lumaDetailActionGlassTile${previewPlaying ? ' isTrailerActive' : ''}${
                          !loading && !detail?.hasPreview ? ' isDisabled' : ''
                        }`}
                        aria-disabled={!loading && !detail?.hasPreview}
                        aria-pressed={previewPlaying}
                        onClick={() => {
                          if (!loading && !detail?.hasPreview) return;
                          handleToggleTrailer();
                        }}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={
                                previewManualLoading && !previewReady
                                  ? 'tr-loading'
                                  : previewPlaying
                                    ? 'tr-playing'
                                    : 'tr-idle'
                              }
                              initial={{ scale: 0.72, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.72, opacity: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              {previewManualLoading && !previewReady ? (
                                <>
                                  <Loader2 size={20} className="spinSlow trailerSpinnerTouch" />
                                  <span
                                    className="trailerRingSpinner trailerSpinnerDesktop"
                                    aria-hidden="true"
                                  />
                                </>
                              ) : previewPlaying ? (
                                <Pause size={19} fill="currentColor" strokeWidth={1.8} />
                              ) : (
                                <PlaySolidIcon size={20} />
                              )}
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">Trailer</span>
                      </LiquidGlassSurface>

                      <LiquidGlassSurface
                        as="button"
                        variant={favorite ? 'tinted' : 'regular'}
                        tint={favorite ? lg.favoriteTint : undefined}
                        theme="dark"
                        shape="rounded-rect"
                        cornerRadius={22}
                        blur={0}
                        refractionHeight={0}
                        refractionAmount={0}
                        vibrancy={false}
                        surfaceColor={
                          favorite
                            ? 'rgba(255, 255, 255, 0.06)'
                            : `rgba(255, 255, 255, ${Math.max(0.065, lg.surfaceOpacity * 0.72).toFixed(3)})`
                        }
                        highlight={{
                          style: 'default',
                          width: 0.6,
                          blurRadius: 0.25,
                          alpha: favorite ? 0.34 : 0.24,
                          angle: 45,
                          falloff: 1.25,
                        }}
                        disableSvgFilter
                        interactive
                        interactiveHighlight
                        className={`lumaDetailActionGlassTile${favorite ? ' isFavorite' : ''}`}
                        aria-label={favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                        aria-pressed={favorite}
                        onClick={handleToggleFavoriteClick}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={favorite ? 'fav' : 'unfav'}
                              initial={{ scale: 0.62, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.62, opacity: 0 }}
                              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              <Heart
                                size={21}
                                strokeWidth={2.1}
                                fill={favorite ? 'currentColor' : 'none'}
                              />
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">{favorite ? 'Preferito' : 'Preferiti'}</span>
                      </LiquidGlassSurface>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`detailActionTile tapScaleBtn${saved ? ' isSaved' : ''}`}
                        onClick={() => onToggleSave(item)}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={saved ? 'in-list' : 'add-list'}
                              initial={{ scale: 0.72, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.72, opacity: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              {saved ? <Check size={22} strokeWidth={2.3} /> : <Plus size={22} strokeWidth={2.1} />}
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">{saved ? 'In lista' : 'La mia lista'}</span>
                      </button>

                      <button
                        type="button"
                        className={`detailActionTile tapScaleBtn${
                          previewPlaying ? ' isTrailerActive' : ''
                        }`}
                        disabled={!loading && !detail?.hasPreview}
                        aria-pressed={previewPlaying}
                        onClick={handleToggleTrailer}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={
                                previewManualLoading && !previewReady
                                  ? 'tr-loading'
                                  : previewPlaying
                                    ? 'tr-playing'
                                    : 'tr-idle'
                              }
                              initial={{ scale: 0.72, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.72, opacity: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              {previewManualLoading && !previewReady ? (
                                <>
                                  <Loader2 size={20} className="spinSlow trailerSpinnerTouch" />
                                  <span
                                    className="trailerRingSpinner trailerSpinnerDesktop"
                                    aria-hidden="true"
                                  />
                                </>
                              ) : previewPlaying ? (
                                <Pause size={19} fill="currentColor" strokeWidth={1.8} />
                              ) : (
                                <PlaySolidIcon size={20} />
                              )}
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">Trailer</span>
                      </button>

                      <button
                        type="button"
                        className={`detailActionTile tapScaleBtn${favorite ? ' isFavorite' : ''}`}
                        aria-label={favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                        aria-pressed={favorite}
                        onClick={handleToggleFavoriteClick}
                      >
                        <span className="detailActionTileIcon">
                          <AnimatePresence mode="wait" initial={false}>
                            <motion.span
                              key={favorite ? 'fav' : 'unfav'}
                              initial={{ scale: 0.62, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              exit={{ scale: 0.62, opacity: 0 }}
                              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                              style={{ display: 'inline-flex' }}
                            >
                              <Heart
                                size={21}
                                strokeWidth={2.1}
                                fill={favorite ? 'currentColor' : 'none'}
                              />
                            </motion.span>
                          </AnimatePresence>
                        </span>
                        <span className="detailActionTileLabel">{favorite ? 'Preferito' : 'Preferiti'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {error && <p className="detailErrorMsg">{error}</p>}

              <AnimatePresence mode="wait" initial={false}>
                {loading && !detail ? (
                  <motion.div
                    key="detail-skeleton"
                    className="detailSkeletonWrap"
                    aria-busy="true"
                    aria-label="Caricamento dettagli"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.14, ease: 'easeOut' } }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="detailSkeletonPlot">
                      <div className="skeleton" style={{ height: 14, width: '96%', borderRadius: 6 }} />
                      <div className="skeleton" style={{ height: 14, width: '88%', borderRadius: 6 }} />
                      <div className="skeleton" style={{ height: 14, width: '62%', borderRadius: 6 }} />
                    </div>

                    <div className="detailSkeletonMiniCredits">
                      <div className="skeleton" style={{ height: 12, width: '78%', borderRadius: 6 }} />
                      <div className="skeleton" style={{ height: 12, width: '54%', borderRadius: 6 }} />
                    </div>

                    <div className="detailSkeletonTabsBar">
                      {shown.type === 'tv' && (
                        <div className="skeleton" style={{ height: 16, width: 58, borderRadius: 6 }} />
                      )}
                      <div className="skeleton" style={{ height: 16, width: 46, borderRadius: 6 }} />
                      <div className="skeleton" style={{ height: 16, width: 62, borderRadius: 6 }} />
                    </div>

                    {shown.type === 'tv' ? (
                      <>
                        <div className="detailSkeletonSeasonsBar">
                          <div className="skeleton" style={{ height: 36, width: 102, borderRadius: 999 }} />
                          <div className="skeleton" style={{ height: 36, width: 102, borderRadius: 999 }} />
                          <div className="skeleton" style={{ height: 36, width: 102, borderRadius: 999 }} />
                        </div>
                        <div className="detailSeasonMetaRow">
                          <span className="skeleton detailSeasonMetaSkel" />
                        </div>
                        <div className="episodesList">
                          {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="episodeRow skeletonRow">
                              <div className="episodeThumb skeleton" />
                              <div className="episodeInfo">
                                <div className="skeleton" style={{ height: 14, width: `${54 + (i % 3) * 11}%`, borderRadius: 6 }} />
                                <div className="skeleton" style={{ height: 11, width: '28%', borderRadius: 5 }} />
                                <div className="skeleton" style={{ height: 11, width: '92%', borderRadius: 5 }} />
                                <div className="skeleton" style={{ height: 11, width: '68%', borderRadius: 5 }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="posterGrid">
                        {Array.from({ length: 9 }).map((_, i) => {
                          const titleW = [78, 66, 84, 72, 86, 64][i % 6];
                          return (
                            <div key={i} className="posterGridItem">
                              <div className="posterCardThumb skeleton" />
                              <div className="skeletonCardInfo">
                                <div className="skeleton" style={{ height: 13, width: `${titleW}%`, borderRadius: 6 }} />
                                <div className="skeleton" style={{ height: 11, width: '36%', borderRadius: 5 }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key={`detail-content-${detail?.id ?? item.id}`}
                    className="detailLoadedBody"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.14 } }}
                    transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {plotText && (
                      <div className="detailPlotBlock">
                        <div
                          className={`detailPlotViewport${plotNeedsToggle && !plotExpanded ? ' isCollapsed' : ''}`}
                          style={{
                            maxHeight:
                              !plotNeedsToggle || plotExpanded
                                ? `${Math.max(plotFullHeight + 6, COLLAPSED_PLOT_PX)}px`
                                : `${COLLAPSED_PLOT_PX}px`,
                          }}
                        >
                          <p ref={measurePlotNode} className="detailPagePlot">
                            {plotText}
                          </p>
                        </div>
                  {plotNeedsToggle && (
                    <button
                      type="button"
                      className="detailPlotToggle"
                      aria-expanded={plotExpanded}
                      onClick={() => setPlotExpanded((v) => !v)}
                    >
                      <ChevronDown
                        size={15}
                        className={`detailPlotChevron${plotExpanded ? ' open' : ''}`}
                      />
                      <span className="detailPlotLabelSlot">
                        <span className={`detailPlotLabelItem${!plotExpanded ? ' visible' : ''}`}>
                          Leggi tutto
                        </span>
                        <span className={`detailPlotLabelItem${plotExpanded ? ' visible' : ''}`}>
                          Mostra meno
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              )}

              {detail &&
                (detail.cast.length > 0 ||
                  detail.directors.length > 0 ||
                  detail.genres.length > 0) && (
                  <div className="detailMiniCredits">
                    {(detail.cast.length > 0 || detail.directors.length > 0) && (
                      <button
                        type="button"
                        className="detailCastMini"
                        onClick={handleOpenDetailsFromMini}
                        aria-label="Mostra cast e dettagli completi"
                      >
                        <span className="detailCastMiniLabel">
                          {detail.cast.length > 0 ? 'Cast:' : 'Regia:'}
                        </span>
                        <span className="detailCastMiniNames">
                          {detail.cast.length > 0
                            ? detail.cast.slice(0, 3).join(', ')
                            : detail.directors.slice(0, 2).join(', ')}
                        </span>
                        {(detail.cast.length > 3 ||
                          (detail.cast.length > 0 && detail.directors.length > 0) ||
                          detail.directors.length > 2) && (
                          <span className="detailCastMiniMore">· altro</span>
                        )}
                      </button>
                    )}

                    {detail.genres.length > 0 && (
                      <div className="detailGenresMini">
                        <span className="detailCastMiniLabel">
                          {detail.genres.length === 1 ? 'Genere:' : 'Generi:'}
                        </span>{' '}
                        <span className="detailCastMiniNames">
                          {detail.genres.map((g, idx) => (
                            <React.Fragment key={g.id}>
                              <button
                                type="button"
                                className="detailMiniGenreBtn"
                                onClick={() => onSelectGenre(g)}
                              >
                                {g.name}
                              </button>
                              {idx < detail.genres.length - 1 && ', '}
                            </React.Fragment>
                          ))}
                        </span>
                      </div>
                    )}
                  </div>
                )}

              {detail && availableTabs.length > 0 && (
                <section className="detailTabsSection">
                  <div
                    ref={tabsBarRef}
                    className="detailTabsBar"
                    role="tablist"
                    aria-label="Sezioni titolo"
                  >
                    {availableTabs.map((tab) => {
                      const isCurrent = effectiveTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={isCurrent}
                          className={`detailTabBtn${isCurrent ? ' active' : ''}`}
                          onClick={() => setActiveTab(tab.id)}
                        >
                          <span>{tab.label}</span>
                          {isCurrent && (
                            <motion.span
                              layoutId={`detailTabUnderline-${detail.id}`}
                              className="detailTabUnderline"
                              transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <AnimatePresence mode="wait" initial={false}>
                    {effectiveTab === 'episodes' && hasEpisodesTab && (
                      <motion.div
                        key="panel-episodes"
                        role="tabpanel"
                        className="detailTabPanel detailEpisodesPanel"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <div className="seasonsBar" role="tablist" aria-label="Seleziona stagione">
                          {detail.seasons.map((s) => {
                            const isCurrent = activeSeason === s.number;
                            return (
                              <button
                                key={s.id}
                                type="button"
                                role="tab"
                                aria-selected={isCurrent}
                                className={`seasonBtn${isCurrent ? ' active' : ''}`}
                                onClick={() => handleSelectSeason(s.number)}
                              >
                                {isCurrent && (
                                  <motion.span
                                    layoutId={`detailSeasonPill-${detail.id}`}
                                    className="seasonBtnActiveBg"
                                    transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                                  />
                                )}
                                <span style={{ position: 'relative', zIndex: 1 }}>
                                  Stagione {s.number}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="detailSeasonMetaRow">
                          <AnimatePresence mode="wait" initial={false}>
                            {loadingSeason ? (
                              <motion.span
                                key="season-meta-skel"
                                className="skeleton detailSeasonMetaSkel"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                                transition={{ duration: 0.18 }}
                              />
                            ) : (
                              <motion.div
                                key={`season-meta-${activeSeason}`}
                                className="detailSeasonMetaBar"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              >
                                <span className="detailSectionCount">
                                  {`${episodes.length} ${episodes.length === 1 ? 'episodio' : 'episodi'}${
                                    totalSeasonMins > 0 ? ` · ${formatDuration(totalSeasonMins)}` : ''
                                  }`}
                                </span>
                                {episodes.length > 0 && (
                                  <button
                                    type="button"
                                    className={`detailSeasonDownloadBtn${
                                      primaryDlStatus === 'completed' ? ' isCompleted' : ''
                                    }${seasonAnyActive ? ' isActive' : ''}`}
                                    onClick={handlePrimaryDownloadClick}
                                  >
                                    {primaryDlStatus !== 'idle' && (
                                      <DownloadRingIcon
                                        status={primaryDlStatus}
                                        progress={primaryDlProgress}
                                        size={18}
                                      />
                                    )}
                                    <span>{primaryDlLabel}</span>
                                  </button>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        <AnimatePresence mode="wait" initial={false}>
                          {loadingSeason ? (
                            <motion.div
                              key="season-loading"
                              className="episodesList"
                              aria-busy="true"
                              aria-label="Caricamento episodi"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0, transition: { duration: 0.14, ease: 'easeOut' } }}
                              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                            >
                              {Array.from({ length: 6 }).map((_, i) => (
                                <div key={i} className="episodeRow skeletonRow">
                                  <div className="episodeThumb skeleton" />
                                  <div className="episodeInfo">
                                    <div
                                      className="skeleton"
                                      style={{ height: 14, width: `${54 + (i % 3) * 11}%`, borderRadius: 6 }}
                                    />
                                    <div
                                      className="skeleton"
                                      style={{ height: 11, width: '28%', borderRadius: 5 }}
                                    />
                                    <div
                                      className="skeleton"
                                      style={{ height: 11, width: '92%', borderRadius: 5 }}
                                    />
                                    <div
                                      className="skeleton"
                                      style={{ height: 11, width: '68%', borderRadius: 5 }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </motion.div>
                          ) : (
                            <motion.div
                              key={`season-${activeSeason}`}
                              className="episodesList"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, transition: { duration: 0.12, ease: 'easeOut' } }}
                              transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                            >
                              {episodes.map((ep) => {
                                const savedEp =
                                  episodeProgress?.[`${detail.id}:${ep.id}`] ||
                                  (progress?.episodeId === ep.id && progress.duration > 0
                                    ? {
                                        currentTime: progress.currentTime,
                                        duration: progress.duration,
                                        completed: isEpisodeCompleted(
                                          progress.currentTime,
                                          progress.duration
                                        ),
                                        updatedAt: progress.updatedAt,
                                      }
                                    : undefined);

                                const isEpCompleted = Boolean(savedEp?.completed);
                                const isCurrentEp = progress?.episodeId === ep.id && !isEpCompleted;
                                const epPct = savedEp
                                  ? isEpCompleted
                                    ? 100
                                    : savedEp.duration > 0
                                      ? Math.min(
                                          99,
                                          Math.max(2, (savedEp.currentTime / savedEp.duration) * 100)
                                        )
                                      : 0
                                  : 0;

                                const epDl = downloads.getItem(detail.id, ep.id);
                                const epDlStatus: DownloadStatus | 'idle' = epDl?.status ?? 'idle';
                                const epDlBusy =
                                  epDlStatus === 'queued' ||
                                  epDlStatus === 'resolving' ||
                                  epDlStatus === 'downloading';
                                const epDlSize =
                                  epDl && epDl.bytesDownloaded > 0
                                    ? formatDownloadBytes(epDl.bytesDownloaded)
                                    : '';
                                const epDlConfirm = Boolean(epDl && confirmDeleteKey === epDl.key);

                                return (
                                  <div key={ep.id} className="episodeRowWrap">
                                    <button
                                      type="button"
                                      className={`episodeRow tapScaleBtn${isCurrentEp ? ' isWatching' : ''}`}
                                      onClick={() => handlePlayEpisode(ep)}
                                    >
                                      <div className="episodeThumb">
                                        {(ep.cover || detail.cover) && (
                                          <img
                                            src={ep.cover || detail.cover}
                                            alt={ep.name}
                                            loading="lazy"
                                            decoding="async"
                                          />
                                        )}
                                        <div className="episodePlayBadge">
                                          <span className="episodePlayCircle">
                                            <PlaySolidIcon size={15} />
                                          </span>
                                        </div>
                                        {epPct > 0 && (
                                          <div className="mediaProgressTrack">
                                            <div
                                              className="mediaProgressFill"
                                              style={{ width: `${epPct}%` }}
                                            />
                                          </div>
                                        )}
                                      </div>
                                      <div className="episodeInfo">
                                        <div className="episodeTitle">
                                          {ep.number}. {ep.name}
                                        </div>
                                        {(ep.duration > 0 ||
                                          isCurrentEp ||
                                          isEpCompleted ||
                                          epDlBusy ||
                                          epDlStatus === 'completed' ||
                                          epDlStatus === 'error') && (
                                          <div className="episodeMetaLine">
                                            {ep.duration > 0 && (
                                              <span>{formatDuration(ep.duration)}</span>
                                            )}
                                            {ep.duration > 0 && (isCurrentEp || isEpCompleted) && (
                                              <span className="episodeMetaDot" aria-hidden="true">
                                                ·
                                              </span>
                                            )}
                                            {isCurrentEp && (
                                              <span className="episodeInProgressTag">In corso</span>
                                            )}
                                            {!isCurrentEp && isEpCompleted && (
                                              <span className="episodeCompletedTag">Visto</span>
                                            )}
                                            {(epDlBusy ||
                                              epDlStatus === 'completed' ||
                                              epDlStatus === 'error') && (
                                              <>
                                                {(ep.duration > 0 || isCurrentEp || isEpCompleted) && (
                                                  <span className="episodeMetaDot" aria-hidden="true">
                                                    ·
                                                  </span>
                                                )}
                                                {epDlStatus === 'completed' ? (
                                                  <span className="episodeOfflineTag">
                                                    {epDlConfirm
                                                      ? 'Tocca per eliminare'
                                                      : `Offline${epDlSize ? ` · ${epDlSize}` : ''}`}
                                                  </span>
                                                ) : epDlStatus === 'error' ? (
                                                  <span className="episodeDlErrorTag">
                                                    Errore · Riprova
                                                  </span>
                                                ) : epDlStatus === 'downloading' ? (
                                                  <span className="episodeDownloadingTag">
                                                    {Math.round(epDl?.progress ?? 0)}%
                                                  </span>
                                                ) : (
                                                  <span className="episodeDownloadingTag">
                                                    {epDlStatus === 'queued' ? 'In coda' : 'Prep…'}
                                                  </span>
                                                )}
                                              </>
                                            )}
                                          </div>
                                        )}
                                        {ep.plot && <p className="episodePlot">{ep.plot}</p>}
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      className={`episodeDlBtn${
                                        epDlStatus === 'completed' ? ' isCompleted' : ''
                                      }${epDlBusy ? ' isBusy' : ''}`}
                                      aria-label={
                                        epDlStatus === 'completed'
                                          ? `Elimina download episodio ${ep.number}`
                                          : epDlBusy
                                            ? `Annulla download episodio ${ep.number}`
                                            : `Scarica episodio ${ep.number}`
                                      }
                                      title={
                                        epDlStatus === 'completed'
                                          ? 'Scaricato (tocca 2 volte per eliminare)'
                                          : epDlBusy
                                            ? 'Annulla download'
                                            : 'Scarica episodio'
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleEpisodeDownloadClick(ep);
                                      }}
                                    >
                                      <DownloadRingIcon
                                        status={epDlStatus}
                                        progress={epDl?.progress ?? 0}
                                        size={26}
                                      />
                                    </button>
                                  </div>
                                );
                              })}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    )}

                    {effectiveTab === 'related' && hasRelatedTab && (
                      <motion.div
                        key="panel-related"
                        role="tabpanel"
                        className="detailTabPanel"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                      >
                        <div className="posterGrid detailRelatedGrid">
                          {detail.related.slice(0, 18).map((rel) => {
                            const relImg = rel.poster || rel.cover || rel.backdrop;
                            return (
                              <button
                                key={rel.id}
                                type="button"
                                className="posterGridItem"
                                {...makeLongPressProps(
                                  onLongPressRelated ? () => onLongPressRelated(rel) : undefined,
                                  () => onSelectRelated(rel)
                                )}
                              >
                                <div className="posterCardThumb">
                                  {relImg ? (
                                    <img
                                      src={relImg}
                                      alt={rel.name}
                                      className="mediaCardImg"
                                      loading="lazy"
                                      decoding="async"
                                    />
                                  ) : (
                                    <div
                                      className="skeleton"
                                      style={{ width: '100%', height: '100%' }}
                                    />
                                  )}
                                  {showRatings && rel.score && (
                                    <span className="posterScorePill">
                                      <RatingStarIcon size={9.5} />
                                      <span>{rel.score}</span>
                                    </span>
                                  )}
                                </div>
                                <div className="mediaCardInfo">
                                  <div className="mediaCardTitle">{rel.name}</div>
                                  <div className="mediaCardSub">{rel.year}</div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}

                    {effectiveTab === 'details' && (
                      <motion.div
                        key="panel-details"
                        role="tabpanel"
                        className="detailTabPanel detailInfoList"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                      >
                        {detail.cast.length > 0 && (
                          <div className="detailInfoBlock">
                            <span className="detailInfoLabel">Cast</span>
                            <p className="detailInfoValue detailCreditVal">
                              {detail.cast.join(', ')}
                            </p>
                          </div>
                        )}

                        {detail.directors.length > 0 && (
                          <div className="detailInfoBlock">
                            <span className="detailInfoLabel">Regia</span>
                            <p className="detailInfoValue detailCreditVal">
                              {detail.directors.join(', ')}
                            </p>
                          </div>
                        )}

                        {detail.genres.length > 0 && (
                          <div className="detailInfoBlock">
                            <span className="detailInfoLabel">Genere</span>
                            <div className="detailInfoGenresLine">
                              {detail.genres.map((g, idx) => (
                                <React.Fragment key={g.id}>
                                  <button
                                    type="button"
                                    className="detailInfoGenreLink"
                                    onClick={() => onSelectGenre(g)}
                                  >
                                    {g.name}
                                  </button>
                                  {idx < detail.genres.length - 1 && (
                                    <span className="detailInfoGenreSep">, </span>
                                  )}
                                </React.Fragment>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="detailInfoMetaGrid">
                          <div className="detailInfoBlock">
                            <span className="detailInfoLabel">Lingua</span>
                            <span className="detailInfoValue">Italiano</span>
                          </div>

                          {detail.year && (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Anno</span>
                              <span className="detailInfoValue">{detail.year}</span>
                            </div>
                          )}

                          {detail.type === 'tv' && detail.seasons.length > 0 ? (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Stagioni</span>
                              <span className="detailInfoValue">
                                {detail.seasons.length === 1
                                  ? '1 stagione'
                                  : `${detail.seasons.length} stagioni`}
                              </span>
                            </div>
                          ) : detail.runtime > 0 ? (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Durata</span>
                              <span className="detailInfoValue">
                                {formatDuration(detail.runtime)}
                              </span>
                            </div>
                          ) : null}

                          {detail.score && (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Valutazione</span>
                              <span className="detailInfoValue detailInfoRatingVal">
                                <RatingStarIcon size={13} />
                                <span>{detail.score} / 10</span>
                              </span>
                            </div>
                          )}

                          {detail.quality && (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Qualità</span>
                              <span className="detailInfoValue">{detail.quality}</span>
                            </div>
                          )}

                          {detail.age ? (
                            <div className="detailInfoBlock">
                              <span className="detailInfoLabel">Età consigliata</span>
                              <span className="detailInfoValue">{detail.age}+</span>
                            </div>
                          ) : null}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.article>
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {actionToast && (
          <motion.div
            key="detail-action-toast"
            className={`settingsToast${lg.enabled ? ' isLiquidGlass' : ''}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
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
                {actionToast}
              </LiquidGlassSurface>
            ) : (
              actionToast
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
