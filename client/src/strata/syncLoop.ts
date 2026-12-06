export type SyncLoopStatus = "ok" | "reconnecting";

export interface SyncLoopOptions {
  intervalMs: number;
  tick: () => Promise<void>;
  onStatus?: (status: SyncLoopStatus, elapsedMs: number) => void;
  pauseWhenHidden?: boolean;
}

/**
 * Single-flight HTTP poll loop: never overlaps, backs off 1s then 2s on
 * failure or a request taking more than 1s, then auto-recovers.
 */
export function startSyncLoop(opts: SyncLoopOptions): () => void {
  let cancelled = false;
  let timer: number | null = null;
  let inFlight = false;
  let failCount = 0;

  const clearTimer = () => {
    if (timer != null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (ms: number) => {
    if (cancelled) return;
    clearTimer();
    timer = window.setTimeout(() => {
      void run();
    }, Math.max(0, ms));
  };

  const run = async () => {
    if (cancelled) return;
    if (inFlight) {
      schedule(opts.intervalMs);
      return;
    }
    if (
      opts.pauseWhenHidden &&
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      schedule(opts.intervalMs);
      return;
    }

    inFlight = true;
    const started = Date.now();
    let ok = false;
    try {
      await opts.tick();
      ok = true;
    } catch {
      ok = false;
    }
    const elapsed = Date.now() - started;
    inFlight = false;
    if (cancelled) return;

    const slowOrFail = !ok || elapsed > 1000;
    if (slowOrFail) {
      failCount = Math.min(2, failCount + 1);
      opts.onStatus?.("reconnecting", elapsed);
    } else {
      failCount = 0;
      opts.onStatus?.("ok", elapsed);
    }

    const wait = slowOrFail ? (failCount <= 1 ? 1000 : 2000) : opts.intervalMs;
    schedule(wait);
  };

  const onVis = () => {
    if (typeof document === "undefined") return;
    if (document.visibilityState === "visible" && !inFlight) {
      schedule(0);
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVis);
  }
  void run();

  return () => {
    cancelled = true;
    clearTimer();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVis);
    }
  };
}
