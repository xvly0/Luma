export type ThemeId = 'obsidian' | 'amoled' | 'midnight' | 'crimson';
export type AccentId = 'red' | 'white' | 'blue' | 'emerald' | 'violet';
export type FullscreenOrientationId = 'left' | 'right' | 'sensor';
export type StartTabId = 'home' | 'news' | 'explore' | 'library';
export type GlassProfileId = 'light' | 'balanced' | 'vivid';

export interface AppSettings {
  theme: ThemeId;
  accent: AccentId;
  profileName: string;
  profileNameColor: string;
  profileAvatar: string;
  showRatings: boolean;
  mobileGridCols: 2 | 3;
  heroAutoplay: boolean;
  reducedMotion: boolean;
  liquidGlassMobile: boolean;
  glassProfile: GlassProfileId;
  glassRefraction: number;
  glassBlur: number;
  glassSurfaceOpacity: number;
  glassChromatic: boolean;
  startTab: StartTabId;
  trailerPreview: boolean;
  autoNextEpisode: boolean;
  skipSeconds: 5 | 10 | 15 | 30;
  saveWatchHistory: boolean;
  fullscreenOrientation: FullscreenOrientationId;
  partyFloatingBubbles: boolean;
  partyAutoOpenChat: boolean;
  partyDefaultAllowAll: boolean;
  partySwipeHaptics: boolean;
  partyShowAvatars: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'obsidian',
  accent: 'red',
  profileName: '',
  profileNameColor: '',
  profileAvatar: '',
  showRatings: true,
  mobileGridCols: 3,
  heroAutoplay: true,
  reducedMotion: false,
  liquidGlassMobile: true,
  glassProfile: 'balanced',
  glassRefraction: 24,
  glassBlur: 1.5,
  glassSurfaceOpacity: 0.12,
  glassChromatic: true,
  startTab: 'home',
  trailerPreview: true,
  autoNextEpisode: false,
  skipSeconds: 10,
  saveWatchHistory: true,
  fullscreenOrientation: 'left',
  partyFloatingBubbles: true,
  partyAutoOpenChat: true,
  partyDefaultAllowAll: false,
  partySwipeHaptics: true,
  partyShowAvatars: true,
};

export const NAME_COLOR_PRESETS: Array<{ id: string; label: string; hex: string }> = [
  { id: '', label: 'Casuale', hex: '' },
  { id: '#ff6b6b', label: 'Corallo', hex: '#ff6b6b' },
  { id: '#fb923c', label: 'Ambra', hex: '#fb923c' },
  { id: '#ffd166', label: 'Oro', hex: '#ffd166' },
  { id: '#34d399', label: 'Menta', hex: '#34d399' },
  { id: '#4ecdc4', label: 'Turchese', hex: '#4ecdc4' },
  { id: '#60a5fa', label: 'Cielo', hex: '#60a5fa' },
  { id: '#a78bfa', label: 'Lavanda', hex: '#a78bfa' },
  { id: '#f472b6', label: 'Rosa', hex: '#f472b6' },
];

export const ACCENT_COLORS: Record<AccentId, { label: string; hex: string }> = {
  red: { label: 'Cinema', hex: '#E50914' },
  white: { label: 'Puro', hex: '#FFFFFF' },
  blue: { label: 'Oceano', hex: '#3B82F6' },
  emerald: { label: 'Smeraldo', hex: '#10B981' },
  violet: { label: 'Ametista', hex: '#A855F7' },
};

export const THEMES: {
  id: ThemeId;
  name: string;
  desc: string;
  bg: string;
  surface: string;
  ring: string;
}[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    desc: 'Dark neutro cinema',
    bg: '#090A0D',
    surface: '#161922',
    ring: 'rgba(255,255,255,0.2)',
  },
  {
    id: 'amoled',
    name: 'AMOLED',
    desc: 'Nero assoluto OLED',
    bg: '#000000',
    surface: '#111216',
    ring: 'rgba(255,255,255,0.24)',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    desc: 'Blu notte profondo',
    bg: '#080D18',
    surface: '#131D31',
    ring: 'rgba(96,165,250,0.34)',
  },
  {
    id: 'crimson',
    name: 'Noir',
    desc: 'Antracite caldo',
    bg: '#0E0A0C',
    surface: '#1D1418',
    ring: 'rgba(244,63,94,0.3)',
  },
];

const SETTINGS_KEY = 'vela_settings_v1';

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const legacyName = localStorage.getItem('vela_party_name_v1') || '';
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        profileName: legacyName,
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    let migratedBlur = parsed.glassBlur;
    let migratedChromatic = parsed.glassChromatic;
    try {
      if (
        !localStorage.getItem('vela_lg_blur_v2') &&
        parsed.glassBlur === 5 &&
        (!parsed.glassProfile || parsed.glassProfile === 'balanced')
      ) {
        migratedBlur = 1.5;
        localStorage.setItem('vela_lg_blur_v2', '1');
      }
      if (!localStorage.getItem('vela_lg_chroma_v1')) {
        if (
          parsed.glassChromatic === false &&
          (!parsed.glassProfile || parsed.glassProfile === 'balanced')
        ) {
          migratedChromatic = true;
        }
        localStorage.setItem('vela_lg_chroma_v1', '1');
      }
    } catch {
    }
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      ...(migratedBlur !== undefined ? { glassBlur: migratedBlur } : {}),
      ...(migratedChromatic !== undefined ? { glassChromatic: migratedChromatic } : {}),
      profileName:
        typeof parsed.profileName === 'string' ? parsed.profileName : legacyName,
      profileNameColor:
        typeof parsed.profileNameColor === 'string' &&
        /^#[0-9a-fA-F]{6}$/.test(parsed.profileNameColor)
          ? parsed.profileNameColor.toLowerCase()
          : '',
      profileAvatar: typeof parsed.profileAvatar === 'string' ? parsed.profileAvatar : '',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    if (next.profileName.trim()) {
      localStorage.setItem('vela_party_name_v1', next.profileName.trim().slice(0, 22));
    }
  } catch {
  }
}

let lastDesktopThemeSignature = '';

function syncDesktopWindowTheme(themeId: ThemeId, accentHex: string): void {
  if (typeof window === 'undefined') return;
  const host = window.location.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') return;
  const theme = THEMES.find((x) => x.id === themeId) || THEMES[0];
  const signature = `${theme.id}:${theme.bg}:${theme.surface}:${accentHex}`;
  if (signature === lastDesktopThemeSignature) return;
  lastDesktopThemeSignature = signature;
  fetch('/api/desktop/theme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      theme: theme.id,
      bg: theme.bg,
      surface: theme.surface,
      accent: accentHex,
    }),
  }).catch(() => {});
}

export function applySettingsToDocument(settings: AppSettings): void {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.dataset.accent = settings.accent;
  root.dataset.gridCols = String(settings.mobileGridCols);
  root.dataset.reducedMotion = settings.reducedMotion ? 'true' : 'false';
  const accentHex = ACCENT_COLORS[settings.accent]?.hex || '#E50914';
  root.style.setProperty('--accent-red', accentHex);
  root.style.setProperty('--accent-ink', settings.accent === 'white' ? '#090a0d' : '#ffffff');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const t = THEMES.find((x) => x.id === settings.theme);
    if (t) meta.setAttribute('content', t.bg);
  }
  syncDesktopWindowTheme(settings.theme, accentHex);
  const bridge = (
    window as unknown as {
      VelaAndroid?: { setFullscreenOrientation?: (mode: string) => void };
    }
  ).VelaAndroid;
  if (bridge && typeof bridge.setFullscreenOrientation === 'function') {
    try {
      bridge.setFullscreenOrientation(settings.fullscreenOrientation);
    } catch {
    }
  }
}
