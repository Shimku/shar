import React, { useEffect, useRef, useState } from "react";
import type { SphereCanvasHandle } from "@/strata/SphereCanvas";
import {
  PINCH_DEBOUNCE_MS,
  classifyGesture,
  mirroredClientPoint,
  smoothCoord,
  type HandGesture,
  type HandLandmark,
} from "@/strata/hands/handsGestures";
import { getHandsDeviceId, joinHandsPlayer, sendHandsTap } from "@/strata/hands/handsPlayer";
import { createHandLandmarker } from "@/strata/hands/mediapipeHands";

export type HandsStatus = "live" | "off";

export interface HandGestureOverlayProps {
  sphereRef: React.RefObject<SphereCanvasHandle | null>;
  roundId: number;
  roundStatus: "waiting" | "active" | "paused" | "completed";
  onStatus: (status: HandsStatus) => void;
}

function palmFromLandmarks(lm: HandLandmark[]): HandLandmark {
  const idx = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;
  let n = 0;
  for (const i of idx) {
    if (!lm[i]) continue;
    x += lm[i].x;
    y += lm[i].y;
    n += 1;
  }
  if (n === 0) return lm[0] ?? { x: 0.5, y: 0.5 };
  return { x: x / n, y: y / n };
}

export default function HandGestureOverlay({
  sphereRef,
  roundId,
  roundStatus,
  onStatus,
}: HandGestureOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HandGesture>("POINT");
  const [label, setLabel] = useState<HandGesture | null>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  const sphereHandleRef = useRef(sphereRef);
  sphereHandleRef.current = sphereRef;
  const roundRef = useRef({ roundId, roundStatus });
  roundRef.current = { roundId, roundStatus };

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let stream: MediaStream | null = null;
    let landmarker: Awaited<ReturnType<typeof createHandLandmarker>> | null = null;
    let lastTs = 0;
    let lastDetectTs = -1;
    let gesture: HandGesture = "POINT";
    let cursorX = window.innerWidth * 0.5;
    let cursorY = window.innerHeight * 0.5;
    let hasCursor = false;
    let lastPalmX = 0;
    let lastPalmY = 0;
    let hasPalm = false;
    let lastPinchAt = 0;
    let wasPinch = false;
    let fistActive = false;
    let lastLabelAt = 0;
    let pinchFlashAt = 0;
    const deviceId = getHandsDeviceId();

    const drawCursor = (x: number, y: number, visible: boolean, now: number) => {
      const el = cursorRef.current;
      if (!el) return;
      el.style.opacity = visible ? "1" : "0";
      const age = pinchFlashAt > 0 ? Math.min(1, (now - pinchFlashAt) / 180) : 1;
      const flash = age < 1 ? 1 - age : 0;
      const scale = flash > 0 ? 0.28 + 0.72 * (1 - flash) : 1;
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
    };

    const tick = (now: number) => {
      if (cancelled) return;
      raf = window.requestAnimationFrame(tick);
      const video = videoRef.current;
      if (!video || !landmarker || video.readyState < 2 || video.videoWidth < 8) return;
      if (now - lastDetectTs < 24) return;
      lastDetectTs = now;
      const ts = Math.max(now, lastTs + 1);
      lastTs = ts;
      try {
        const result = landmarker.detectForVideo(video, ts);
        const lm = result.landmarks?.[0] as HandLandmark[] | undefined;
        const w = window.innerWidth;
        const h = window.innerHeight;

        if (!lm || lm.length < 21) {
          if (fistActive) {
            fistActive = false;
            sphereHandleRef.current.current?.setHandRotateActive(false);
          }
          hasPalm = false;
          wasPinch = false;
          if (now - lastLabelAt > 180) {
            labelRef.current = "POINT";
            setLabel(null);
            lastLabelAt = now;
          }
          drawCursor(cursorX, cursorY, false, now);
          return;
        }

        gesture = classifyGesture(lm, gesture);
        if (gesture !== labelRef.current && now - lastLabelAt > 80) {
          labelRef.current = gesture;
          setLabel(gesture);
          lastLabelAt = now;
        }

        const target = mirroredClientPoint(lm[8], w, h);
        if (!hasCursor) {
          cursorX = target.x;
          cursorY = target.y;
          hasCursor = true;
        } else {
          cursorX = smoothCoord(cursorX, target.x);
          cursorY = smoothCoord(cursorY, target.y);
        }

        if (gesture === "FIST") {
          const palm = palmFromLandmarks(lm);
          const px = (1 - palm.x) * w;
          const py = palm.y * h;
          if (!fistActive) {
            fistActive = true;
            sphereHandleRef.current.current?.setHandRotateActive(true);
            hasPalm = false;
          }
          if (hasPalm) {
            const dx = (px - lastPalmX) * 0.55;
            const dy = (py - lastPalmY) * 0.55;
            if (Math.hypot(dx, dy) > 0.4) {
              sphereHandleRef.current.current?.nudgeRotation(dx, dy);
            }
          }
          lastPalmX = px;
          lastPalmY = py;
          hasPalm = true;
          wasPinch = false;
          drawCursor(cursorX, cursorY, false, now);
          return;
        }

        if (fistActive) {
          fistActive = false;
          sphereHandleRef.current.current?.setHandRotateActive(false);
        }
        hasPalm = false;

        if (gesture === "PINCH") {
          if (!wasPinch && now - lastPinchAt >= PINCH_DEBOUNCE_MS) {
            lastPinchAt = now;
            wasPinch = true;
            pinchFlashAt = now;
            const cell = sphereHandleRef.current.current?.pickPlayCellAt(cursorX, cursorY);
            if (cell != null && roundRef.current.roundStatus === "active") {
              void sendHandsTap({
                deviceId,
                roundId: roundRef.current.roundId,
                cellIndex: cell,
              }).catch(() => {});
            }
          }
        } else {
          wasPinch = false;
        }

        drawCursor(cursorX, cursorY, true, now);
      } catch {
        // Keep /screen working if a detect frame fails.
      }
    };

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        });
        const video = videoRef.current;
        if (!video || cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play().catch(() => {});
        landmarker = await createHandLandmarker();
        if (cancelled) {
          landmarker.close();
          return;
        }
        onStatusRef.current("live");
        void joinHandsPlayer(deviceId).catch(() => {});
        raf = window.requestAnimationFrame(tick);
      } catch {
        if (!cancelled) onStatusRef.current("off");
      }
    };

    void start();

    const heartbeat = window.setInterval(() => {
      void joinHandsPlayer(deviceId).catch(() => {});
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      if (raf) window.cancelAnimationFrame(raf);
      if (fistActive) {
        sphereHandleRef.current.current?.setHandRotateActive(false);
      }
      try {
        landmarker?.close();
      } catch {
        // ignore
      }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-[25]">
      <div
        ref={cursorRef}
        aria-hidden="true"
        className="absolute top-0 left-0 rounded-full"
        style={{
          width: 28,
          height: 28,
          border: "1px solid #ffffff",
          opacity: 0,
          willChange: "transform",
        }}
      />
      <div className="absolute top-20 right-8 flex flex-col items-end gap-2">
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className="block bg-black"
          style={{
            width: 160,
            height: 120,
            objectFit: "cover",
            transform: "scaleX(-1)",
            filter: "grayscale(1)",
            outline: "1px solid #ffffff",
          }}
        />
        <p className="font-doto text-xs tracking-widest text-white">{label ?? ""}</p>
      </div>
    </div>
  );
}
