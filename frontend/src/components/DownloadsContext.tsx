import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiCancelDownload,
  apiDeleteDownload,
  apiStartDownload,
  buildOfflineHlsUrl,
  fetchDownloadsList,
  makeDownloadKey,
  type DownloadItem,
  type StartDownloadParams,
} from '../utils/downloads';

export interface DownloadsContextValue {
  items: DownloadItem[];
  byKey: Map<string, DownloadItem>;
  getItem: (titleId: number, episodeId?: number | null) => DownloadItem | undefined;
  getOfflineHlsUrl: (titleId: number, episodeId?: number | null) => string | null;
  startDownload: (params: StartDownloadParams) => Promise<void>;
  startBatchDownloads: (paramsList: StartDownloadParams[]) => Promise<void>;
  cancelDownload: (key: string) => Promise<void>;
  deleteDownload: (key: string) => Promise<void>;
  deleteSeriesDownloads: (titleId: number) => Promise<void>;
  refresh: () => Promise<void>;
}

const DEFAULT_CTX: DownloadsContextValue = {
  items: [],
  byKey: new Map(),
  getItem: () => undefined,
  getOfflineHlsUrl: () => null,
  startDownload: async () => {},
  startBatchDownloads: async () => {},
  cancelDownload: async () => {},
  deleteDownload: async () => {},
  deleteSeriesDownloads: async () => {},
  refresh: async () => {},
};

const DownloadsContext = createContext<DownloadsContextValue>(DEFAULT_CTX);

function areDownloadListsEqual(a: DownloadItem[], b: DownloadItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.key !== y.key ||
      x.status !== y.status ||
      x.progress !== y.progress ||
      x.bytesDownloaded !== y.bytesDownloaded ||
      x.downloadedSegments !== y.downloadedSegments ||
      x.totalSegments !== y.totalSegments ||
      x.error !== y.error
    ) {
      return false;
    }
  }
  return true;
}

export function DownloadsProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const commitList = useCallback((next: DownloadItem[]) => {
    if (!mountedRef.current) return;
    setItems((prev) => (areDownloadListsEqual(prev, next) ? prev : next));
  }, []);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const list = await fetchDownloadsList();
      commitList(list);
    } finally {
      inFlightRef.current = false;
    }
  }, [commitList]);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mountedRef.current = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  const hasActive = useMemo(
    () =>
      items.some(
        (it) =>
          it.status === 'queued' || it.status === 'resolving' || it.status === 'downloading'
      ),
    [items]
  );

  useEffect(() => {
    if (!hasActive) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    }, 950);
    return () => window.clearInterval(id);
  }, [hasActive, refresh]);

  const byKey = useMemo(() => {
    const m = new Map<string, DownloadItem>();
    for (const it of items) m.set(it.key, it);
    return m;
  }, [items]);

  const getItem = useCallback(
    (titleId: number, episodeId?: number | null) => {
      return byKey.get(makeDownloadKey(titleId, episodeId));
    },
    [byKey]
  );

  const getOfflineHlsUrl = useCallback(
    (titleId: number, episodeId?: number | null) => {
      const it = byKey.get(makeDownloadKey(titleId, episodeId));
      if (!it || it.status !== 'completed') return null;
      return buildOfflineHlsUrl(it.key);
    },
    [byKey]
  );

  const startDownload = useCallback(async (params: StartDownloadParams) => {
    const created = await apiStartDownload(params);
    if (created && mountedRef.current) {
      setItems((prev) => [created, ...prev.filter((x) => x.key !== created.key)]);
    }
  }, []);

  const startBatchDownloads = useCallback(
    async (paramsList: StartDownloadParams[]) => {
      if (paramsList.length === 0) return;
      const createdMap = new Map<string, DownloadItem>();
      // Fire in small parallel waves (6 at a time) so queuing a 24-ep season is instant
      const chunkSize = 6;
      for (let i = 0; i < paramsList.length; i += chunkSize) {
        const chunk = paramsList.slice(i, i + chunkSize);
        const results = await Promise.all(chunk.map((p) => apiStartDownload(p)));
        for (const item of results) {
          if (item) createdMap.set(item.key, item);
        }
      }
      if (createdMap.size > 0 && mountedRef.current) {
        setItems((prev) => {
          const kept = prev.filter((x) => !createdMap.has(x.key));
          return [...Array.from(createdMap.values()), ...kept];
        });
      }
    },
    []
  );

  const cancelDownload = useCallback(
    async (key: string) => {
      const next = await apiCancelDownload(key);
      commitList(next);
    },
    [commitList]
  );

  const deleteDownload = useCallback(
    async (key: string) => {
      const next = await apiDeleteDownload({ key });
      commitList(next);
    },
    [commitList]
  );

  const deleteSeriesDownloads = useCallback(
    async (titleId: number) => {
      const next = await apiDeleteDownload({ titleId });
      commitList(next);
    },
    [commitList]
  );

  const value = useMemo<DownloadsContextValue>(
    () => ({
      items,
      byKey,
      getItem,
      getOfflineHlsUrl,
      startDownload,
      startBatchDownloads,
      cancelDownload,
      deleteDownload,
      deleteSeriesDownloads,
      refresh,
    }),
    [
      items,
      byKey,
      getItem,
      getOfflineHlsUrl,
      startDownload,
      startBatchDownloads,
      cancelDownload,
      deleteDownload,
      deleteSeriesDownloads,
      refresh,
    ]
  );

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
}

export function useDownloads(): DownloadsContextValue {
  return useContext(DownloadsContext);
}
