import { generateFriendlyNickname } from "@shared/strata";

const DEVICE_ID_KEY = "strata_device_id_v1";
const NICKNAME_KEY = "strata_nickname_v1";
const QUEUE_KEY = "strata_offline_queue_v1";
const PREFS_KEY = "strata_prefs_v1";
const HOST_TOKEN_KEY = "strata_host_token_v1";
const ONBOARDED_KEY = "strata_onboarded_v1";
const PAINT_HINT_KEY = "strata_paint_hint_v1";

export interface StrataPrefs {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  reducedMotion: boolean;
  liteMode: boolean;
}

export interface QueuedTap {
  cellIndex: number;
  ts: number;
  useChisel?: boolean;
  useShockwave?: boolean;
}

export interface QueuedPaintStroke {
  cellIndex: number;
  paletteIndex: number;
}

export interface PendingBatchPayload {
  batchId: string;
  roundId?: number;
  taps: QueuedTap[];
  paintStrokes: QueuedPaintStroke[];
}

export function getOrCreateDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getStoredNickname(): string {
  try {
    let nick = localStorage.getItem(NICKNAME_KEY);
    if (!nick) {
      nick = generateFriendlyNickname();
      localStorage.setItem(NICKNAME_KEY, nick);
    }
    return nick;
  } catch {
    return generateFriendlyNickname();
  }
}

export function setStoredNickname(nick: string) {
  try {
    localStorage.setItem(NICKNAME_KEY, nick);
  } catch {
    // ignore
  }
}

export function getStoredPrefs(): StrataPrefs {
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const defaults: StrataPrefs = {
    soundEnabled: true,
    hapticsEnabled: true,
    reducedMotion: Boolean(prefersReduced),
    liteMode: false,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveStoredPrefs(prefs: StrataPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function loadPendingBatches(): PendingBatchPayload[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePendingBatches(batches: PendingBatchPayload[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(batches.slice(-40)));
  } catch {
    // ignore
  }
}

export function hasSeenOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDED_KEY, "1");
  } catch {
    // ignore
  }
}

export function hasSeenPaintHint(): boolean {
  try {
    return localStorage.getItem(PAINT_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function markPaintHintSeen() {
  try {
    localStorage.setItem(PAINT_HINT_KEY, "1");
  } catch {
    // ignore
  }
}

export function getHostToken(): string | null {
  try {
    return sessionStorage.getItem(HOST_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setHostToken(token: string | null) {
  try {
    if (token) sessionStorage.setItem(HOST_TOKEN_KEY, token);
    else sessionStorage.removeItem(HOST_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function hostHeaders(): Record<string, string> {
  const token = getHostToken();
  return token ? { "X-Strata-Host-Token": token } : {};
}

export function triggerHaptic(pattern: number | number[], enabled: boolean) {
  if (!enabled) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported environments
  }
}

export function makeBatchId(): string {
  return `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
