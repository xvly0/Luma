export type UpdateLifecycleState =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'restarting'
  | 'failed';

export interface UpdateStatus {
  supported: boolean;
  platform: 'android' | 'windows' | string;
  repo: string;
  installedVersion: string;
  state: UpdateLifecycleState;
  manual: boolean;
  version: string | null;
  bytes: number;
  notes: string;
  progress: number | null;
  reason: string | null;
}

async function parseJson<T>(res: Response): Promise<T | null> {
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchUpdateStatus(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch('/api/update/status', { cache: 'no-store' });
    return await parseJson<UpdateStatus>(res);
  } catch {
    return null;
  }
}

export async function triggerUpdateCheck(manual: boolean): Promise<UpdateStatus | null> {
  try {
    const res = await fetch(`/api/update/check?manual=${manual ? '1' : '0'}`, {
      method: 'POST',
      cache: 'no-store',
    });
    return await parseJson<UpdateStatus>(res);
  } catch {
    return null;
  }
}

export async function triggerUpdateInstall(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch('/api/update/install', {
      method: 'POST',
      cache: 'no-store',
    });
    return await parseJson<UpdateStatus>(res);
  } catch {
    return null;
  }
}

export async function dismissUpdate(): Promise<UpdateStatus | null> {
  try {
    const res = await fetch('/api/update/dismiss', {
      method: 'POST',
      cache: 'no-store',
    });
    return await parseJson<UpdateStatus>(res);
  } catch {
    return null;
  }
}

export function requestAndroidInstallPermission(): boolean {
  const bridge = (
    window as unknown as {
      VelaAndroid?: { requestInstallPermission?: () => boolean };
    }
  ).VelaAndroid;
  if (typeof bridge?.requestInstallPermission === 'function') {
    try {
      return Boolean(bridge.requestInstallPermission());
    } catch {
      return false;
    }
  }
  return false;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}
