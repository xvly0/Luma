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
  cancelDownload: async () => {},
  deleteDownload: async () => {},
  deleteSeriesDownloads: async () => {},
  refresh: async () => {},
};

const DownloadsContext = createContext<DownloadsContextValue>(DEFAULT_CTX);

export function DownloadsProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const list = await fetchDownloadsList();
    if (mountedRef.current) setItems(list);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    return () => {
      mountedRef.current = false;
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
      refresh();
    }, 750);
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

  const cancelDownload = useCallback(async (key: string) => {
    const next = await apiCancelDownload(key);
    if (mountedRef.current) setItems(next);
  }, []);

  const deleteDownload = useCallback(async (key: string) => {
    const next = await apiDeleteDownload({ key });
    if (mountedRef.current) setItems(next);
  }, []);

  const deleteSeriesDownloads = useCallback(async (titleId: number) => {
    const next = await apiDeleteDownload({ titleId });
    if (mountedRef.current) setItems(next);
  }, []);

  const value = useMemo<DownloadsContextValue>(
    () => ({
      items,
      byKey,
      getItem,
      getOfflineHlsUrl,
      startDownload,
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
