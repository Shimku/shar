import { makeBatchId } from "@/strata/clientApi";
import { HANDS_NICKNAME } from "@/strata/hands/handsGestures";

const DEVICE_KEY = "strata_hands_device_id_v1";

export function getHandsDeviceId(): string {
  try {
    let id = sessionStorage.getItem(DEVICE_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? `hands_${crypto.randomUUID()}`
          : `hands_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return `hands_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export async function joinHandsPlayer(deviceId: string, nickname = HANDS_NICKNAME): Promise<void> {
  const params = new URLSearchParams({ deviceId, nickname });
  await fetch(`/api/strata/state?${params.toString()}`, { cache: "no-store" });
}

export async function sendHandsTap(opts: {
  deviceId: string;
  roundId: number;
  cellIndex: number;
  nickname?: string;
}): Promise<void> {
  const res = await fetch("/api/strata/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      roundId: opts.roundId || undefined,
      deviceId: opts.deviceId,
      nickname: opts.nickname ?? HANDS_NICKNAME,
      batchId: makeBatchId(),
      taps: [{ cellIndex: opts.cellIndex, ts: Date.now() }],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}
