type BackHandler = () => void;

const backHandlers: Array<{ id: symbol; onBack: BackHandler }> = [];

declare global {
  interface Window {
    __lumaHandleBack?: () => boolean;
  }
}

function installGlobalBackHook(): void {
  if (typeof window === 'undefined') return;
  window.__lumaHandleBack = () => {
    const top = backHandlers[backHandlers.length - 1];
    if (!top) return false;
    top.onBack();
    return true;
  };
}

installGlobalBackHook();

export function registerBackHandler(onBack: BackHandler): () => void {
  installGlobalBackHook();
  const id = Symbol('luma-back');
  backHandlers.push({ id, onBack });
  return () => {
    const idx = backHandlers.findIndex((entry) => entry.id === id);
    if (idx >= 0) backHandlers.splice(idx, 1);
  };
}
