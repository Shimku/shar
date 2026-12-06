import {
  generateFriendlyNickname,
  type BatchDrawStrokeInput,
  type BatchEraseOpInput,
} from "@shared/strata";

const DEVICE_ID_KEY = "strata_device_id_v1";
const NICKNAME_KEY = "strata_nickname_v1";
const QUEUE_KEY = "strata_offline_queue_v2";
const PREFS_KEY = "strata_prefs_v1";
const HOST_TOKEN_KEY = "strata_host_token_v1";

export interface SharPrefs {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  reducedMotion: boolean;
}

export type StrataPrefs = SharPrefs;

export interface QueuedTap {
  cellIndex: number;
  ts: number;
  useChisel?: boolean;
  useShockwave?: boolean;
}

export interface PendingBatchPayload {
  batchId: string;
  roundId?: number;
  taps: QueuedTap[];
  drawStrokes: BatchDrawStrokeInput[];
  eraseOps: BatchEraseOpInput[];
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

export function getStoredPrefs(): SharPrefs {
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const defaults: SharPrefs = {
    soundEnabled: true,
    hapticsEnabled: true,
    reducedMotion: Boolean(prefersReduced),
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      soundEnabled: typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : defaults.soundEnabled,
      hapticsEnabled: typeof parsed.hapticsEnabled === "boolean" ? parsed.hapticsEnabled : defaults.hapticsEnabled,
      reducedMotion: typeof parsed.reducedMotion === "boolean" ? parsed.reducedMotion : defaults.reducedMotion,
    };
  } catch {
    return defaults;
  }
}

export function saveStoredPrefs(prefs: SharPrefs) {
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
