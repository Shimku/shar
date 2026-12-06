import {
  BUNDLED_SOUND_BASE,
  BUNDLED_SOUND_FILES,
  SOUND_SLOT_MAP,
  bundledSoundUrls,
  isLoopSoundSlot,
  normalizeSoundSlotKey,
  type LayerKey,
} from "@shared/strata";

export interface SoundVariantMeta {
  id: number;
  slotKey: string;
  audioUrl: string;
  fileName: string;
  sizeBytes: number;
}

export interface SoundSlotState {
  slotKey: string;
  volume: number;
  variants: SoundVariantMeta[];
  bundled?: { fileName: string; audioUrl: string }[];
}

interface DecodedVariant {
  buffer: AudioBuffer;
  normGain: number;
}

const TARGET_ONESHOT_RMS = 0.18;
const LOOP_ATTENUATION_LINEAR = Math.pow(10, -8 / 20); // loops ~8 dB quieter than one-shots
const TARGET_LOOP_RMS = TARGET_ONESHOT_RMS * LOOP_ATTENUATION_LINEAR;
const MAX_SIMULTANEOUS_VOICES = 10;
const MAX_BREAK_VOICES = 4;
const BREAK_FROM_COLLAPSE_GAIN = 0.5;
const BREAK_FROM_COLLAPSE_HOLD_SEC = 0.35;
const BREAK_FROM_COLLAPSE_FADE_SEC = 0.05;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function measureBufferRms(buffer: AudioBuffer): number {
  let sumSq = 0;
  let activeSamples = 0;
  const threshold = 0.003; // ignore leading/trailing silence (< -50 dBFS)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const s = data[i];
      if (Math.abs(s) >= threshold) {
        sumSq += s * s;
        activeSamples++;
      }
    }
  }
  if (activeSamples === 0) return 0.1;
  return Math.sqrt(sumSq / activeSamples);
}

function randomPitchJitter(): number {
  // ±4% pitch shift
  return 0.96 + Math.random() * 0.08;
}

function randomGainJitter(): number {
  // ±2 dB gain shift
  const db = Math.random() * 4 - 2;
  return Math.pow(10, db / 20);
}

class SharSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private brushLoopBuffer: AudioBuffer | null = null;

  private activeVoices = 0;
  private activeBreakVoices = 0;
  private muted = false;
  private masterVolume = 0.85;

  private slotsMap = new Map<string, SoundSlotState>();
  private decodedCache = new Map<number, DecodedVariant>();
  private decodedUrlCache = new Map<string, DecodedVariant>();
  private loadingPromises = new Map<number, Promise<DecodedVariant | null>>();
  private loadingUrlPromises = new Map<string, Promise<DecodedVariant | null>>();
  private lastPickedBySlot = new Map<string, string>();
  private slotsLoaded = false;

  // Ambient loop state
  private currentAmbientLayer: LayerKey | null = null;
  private ambientStopper: (() => void) | null = null;
  private ambientGainNode: GainNode | null = null;

  // Looping brush draw sound state (paint_dab slot)
  private brushActive = false;
  private brushStopper: (() => void) | null = null;
  private brushGainNode: GainNode | null = null;
  private brushToken = 0;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;

      // Gentle glue compressor on master bus
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 3.0;
      this.compressor.attack.value = 0.006;
      this.compressor.release.value = 0.14;

      // Hard safety limiter so nothing clips or jumps out
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.5;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20.0;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.06;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.limiter);
      this.limiter.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.brushLoopBuffer = this.createBrushLoopBuffer(this.ctx);
      // Slots metadata often arrives before the first gesture; decode now that ctx exists.
      this.preloadSlotBuffers();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createBrushLoopBuffer(ctx: AudioContext): AudioBuffer {
    // 2.2s seamless loop of soft brush texture, RMS-normalised to TARGET_LOOP_RMS (-8 dB)
    const length = Math.floor(ctx.sampleRate * 2.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lp = 0;
    let prev = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lp = lp * 0.82 + white * 0.18;
      const hp = lp - prev * 0.72;
      prev = lp;
      const mod = 0.85 + 0.15 * Math.sin((i / length) * Math.PI * 6);
      data[i] = hp * mod;
    }
    const fade = Math.min(2048, Math.floor(length * 0.08));
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
    const rms = measureBufferRms(buffer);
    const scale = clamp(TARGET_LOOP_RMS / Math.max(0.001, rms), 0.1, 4.0);
    for (let i = 0; i < length; i++) {
      data[i] *= scale;
    }
    return buffer;
  }

  public unlock(): AudioContext | null {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const afterRunning = () => {
      this.preloadSlotBuffers();
      if (this.currentAmbientLayer && !this.muted && !this.ambientStopper) {
        this.startAmbient(this.currentAmbientLayer);
      }
    };
    if (ctx.state === "suspended") {
      ctx.resume().then(afterRunning).catch(() => {});
    } else {
      afterRunning();
    }
    if (!this.slotsLoaded) {
      void this.refreshUploadedSlots();
    }
    return ctx;
  }

  public isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === "running");
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.025
      );
    }
    if (muted) {
      this.stopAmbient();
      this.setBrushLoopActive(false);
    } else if (this.currentAmbientLayer) {
      this.startAmbient(this.currentAmbientLayer);
    }
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = clamp(vol, 0, 1);
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.025);
    }
  }

  public getSlotVolume(slotKey: string): number {
    const norm = normalizeSoundSlotKey(slotKey);
    return clamp(this.slotsMap.get(norm)?.volume ?? 1, 0, 1.5);
  }

  public setSlotVolume(slotKey: string, volume: number) {
    const norm = normalizeSoundSlotKey(slotKey);
    const clamped = clamp(volume, 0, 1.5);
    const existing = this.slotsMap.get(norm);
    if (existing) {
      existing.volume = clamped;
    } else {
      this.slotsMap.set(norm, { slotKey: norm, volume: clamped, variants: [] });
    }
    if (this.ctx && this.ambientGainNode && this.currentAmbientLayer) {
      if (norm === `${this.currentAmbientLayer}_ambient_loop`) {
        this.ambientGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.04);
      }
    }
    if (this.ctx && this.brushGainNode && norm === "paint_dab" && this.brushActive) {
      this.brushGainNode.gain.setTargetAtTime(clamped * 0.72, this.ctx.currentTime, 0.04);
    }
  }

  public async refreshUploadedSlots(): Promise<void> {
    this.slotsLoaded = true;
    try {
      const res = await fetch("/api/strata/sounds", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.slots) {
          const validIds = new Set<number>();
          this.slotsMap.clear();
          for (const [k, raw] of Object.entries(data.slots)) {
            const slot = raw as SoundSlotState;
            const norm = normalizeSoundSlotKey(k);
            const variants = Array.isArray(slot.variants) ? slot.variants : [];
            for (const v of variants) validIds.add(v.id);
            this.slotsMap.set(norm, {
              slotKey: norm,
              volume: clamp(Number(slot.volume ?? 1), 0, 1.5),
              variants,
              bundled: Array.isArray(slot.bundled) ? slot.bundled : [],
            });
          }
          Array.from(this.decodedCache.keys()).forEach((id) => {
            if (!validIds.has(id)) this.decodedCache.delete(id);
          });
        }
      }
    } catch {
      // Fall back to bundled / procedural audio silently
    }
    this.preloadSlotBuffers();
  }

  /** Decode uploaded variants and bundled WAVs. No-op until AudioContext exists. */
  private preloadSlotBuffers() {
    if (!this.ctx) return;
    Array.from(this.slotsMap.values()).forEach((slot) => {
      const isLoop = isLoopSoundSlot(slot.slotKey);
      for (const v of slot.variants) {
        void this.loadVariantBuffer(v, isLoop);
      }
    });
    for (const [slotKey, files] of Object.entries(BUNDLED_SOUND_FILES)) {
      const isLoop = isLoopSoundSlot(slotKey);
      for (const file of files) {
        void this.loadUrlBuffer(`${BUNDLED_SOUND_BASE}/${file}`, isLoop, true);
      }
    }
  }

  private async loadVariantBuffer(
    variant: SoundVariantMeta,
    isLoop: boolean
  ): Promise<DecodedVariant | null> {
    const cached = this.decodedCache.get(variant.id);
    if (cached) return cached;

    const inflight = this.loadingPromises.get(variant.id);
    if (inflight) return inflight;

    const ctx = this.ensureContext();
    if (!ctx) return null;

    const promise = (async (): Promise<DecodedVariant | null> => {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        const res = await fetch(variant.audioUrl);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        const rms = measureBufferRms(decoded);
        const targetRms = isLoop ? TARGET_LOOP_RMS : TARGET_ONESHOT_RMS;
        const normGain = clamp(targetRms / Math.max(0.002, rms), 0.12, 4.5);
        const entry: DecodedVariant = { buffer: decoded, normGain };
        this.decodedCache.set(variant.id, entry);
        return entry;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(variant.id);
      }
    })();

    this.loadingPromises.set(variant.id, promise);
    return promise;
  }

  private async loadUrlBuffer(
    url: string,
    isLoop: boolean,
    bundled: boolean
  ): Promise<DecodedVariant | null> {
    const cached = this.decodedUrlCache.get(url);
    if (cached) return cached;
    const inflight = this.loadingUrlPromises.get(url);
    if (inflight) return inflight;
    const ctx = this.ensureContext();
    if (!ctx) return null;

    const promise = (async (): Promise<DecodedVariant | null> => {
      try {
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        // Bundled Mirelo files are pre-normalised: tiny gain only.
        let normGain = 1;
        if (!bundled) {
          const rms = measureBufferRms(decoded);
          const targetRms = isLoop ? TARGET_LOOP_RMS : TARGET_ONESHOT_RMS;
          normGain = clamp(targetRms / Math.max(0.002, rms), 0.12, 4.5);
        }
        const entry: DecodedVariant = { buffer: decoded, normGain };
        this.decodedUrlCache.set(url, entry);
        return entry;
      } catch {
        return null;
      } finally {
        this.loadingUrlPromises.delete(url);
      }
    })();
    this.loadingUrlPromises.set(url, promise);
    return promise;
  }

  private pickNonRepeating<T extends { id: string }>(slotKey: string, items: T[]): T {
    if (items.length <= 1) return items[0];
    const lastId = this.lastPickedBySlot.get(slotKey);
    const candidates = items.filter((item) => item.id !== lastId);
    const pool = candidates.length > 0 ? candidates : items;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    this.lastPickedBySlot.set(slotKey, chosen.id);
    return chosen;
  }

  private playDecodedOneShot(
    decoded: DecodedVariant,
    slotVolume: number,
    pitchMult: number,
    gainJitter: number
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.muted) return;
    if (this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const src = ctx.createBufferSource();
    src.buffer = decoded.buffer;
    src.playbackRate.value = clamp(pitchMult, 0.7, 1.4);

    const g = ctx.createGain();
    g.gain.value = clamp(decoded.normGain * slotVolume * gainJitter, 0, 4.5);
    src.connect(g);
    g.connect(this.masterGain);

    this.activeVoices++;
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      src.disconnect();
      g.disconnect();
    };
    src.start();
  }

  public async playUploadedVariant(slotKey: string, variantId: number) {
    const norm = normalizeSoundSlotKey(slotKey);
    const slot = this.slotsMap.get(norm);
    const variant = slot?.variants.find((v) => v.id === variantId);
    if (!variant) return;
    const ctx = this.unlock();
    if (!ctx) return;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const isLoop = isLoopSoundSlot(norm);
    const decoded = await this.loadVariantBuffer(variant, isLoop);
    if (!decoded) return;
    this.playDecodedOneShot(decoded, this.getSlotVolume(norm), 1.0, 1.0);
  }

  public async playBundledFile(slotKey: string, audioUrl: string) {
    const norm = normalizeSoundSlotKey(slotKey);
    const ctx = this.unlock();
    if (!ctx) return;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const decoded = await this.loadUrlBuffer(audioUrl, isLoopSoundSlot(norm), true);
    if (!decoded) return;
    this.playDecodedOneShot(decoded, this.getSlotVolume(norm), 1.0, 1.0);
  }

  public playBuiltinVariant(slotKey: string, variantIdx: number) {
    const norm = normalizeSoundSlotKey(slotKey);
    const ctx = this.unlock();
    if (!ctx || !this.masterGain || this.muted) return;
    this.playProceduralSlot(norm, variantIdx, this.getSlotVolume(norm), 1.0, 1.0);
  }

  public playRandomForSlot(slotKey: string) {
    const norm = normalizeSoundSlotKey(slotKey);
    const ctx = this.unlock();
    if (!ctx || !this.masterGain || this.muted) return;
    this.preloadSlotBuffers();
    this.playSlotAudio(norm, this.getSlotVolume(norm), randomPitchJitter(), randomGainJitter());
  }

  /** Uploaded variants, then bundled WAVs, then procedural. Lazy-loads on cache miss. */
  private playSlotAudio(
    norm: string,
    slotVol: number,
    pitch: number,
    jitter: number
  ) {
    const slot = this.slotsMap.get(norm);
    const isLoop = isLoopSoundSlot(norm);
    const uploaded = slot?.variants ?? [];

    const playProcedural = () => {
      if (this.playBreakFromCollapse(norm, slotVol, jitter)) return;
      const builtinCount = Math.max(1, SOUND_SLOT_MAP[norm]?.builtinCount ?? 3);
      const picked = this.pickNonRepeating(
        norm,
        Array.from({ length: builtinCount }, (_, i) => ({ id: `gen:${i}`, idx: i }))
      );
      this.playProceduralSlot(norm, picked.idx, slotVol, pitch, jitter);
    };

    const playBundled = () => {
      const bundledUrls = bundledSoundUrls(norm);
      if (bundledUrls.length === 0) {
        playProcedural();
        return;
      }
      const picked = this.pickNonRepeating(
        norm,
        bundledUrls.map((audioUrl) => ({ id: `bundled:${audioUrl}`, audioUrl }))
      );
      const cached = this.decodedUrlCache.get(picked.audioUrl);
      if (cached) {
        this.playDecodedOneShot(cached, slotVol, pitch, jitter);
        return;
      }
      void this.loadUrlBuffer(picked.audioUrl, isLoop, true).then((dec) => {
        if (dec) this.playDecodedOneShot(dec, slotVol, pitch, jitter);
        else playProcedural();
      });
    };

    if (uploaded.length > 0) {
      const picked = this.pickNonRepeating(
        norm,
        uploaded.map((v) => ({ id: `up:${v.id}`, meta: v }))
      );
      const cached = this.decodedCache.get(picked.meta.id);
      if (cached) {
        this.playDecodedOneShot(cached, slotVol, pitch, jitter);
        return;
      }
      void this.loadVariantBuffer(picked.meta, isLoop).then((dec) => {
        if (dec) this.playDecodedOneShot(dec, slotVol, pitch, jitter);
        else playBundled();
      });
      return;
    }

    playBundled();
  }

  /**
   * Tile breaks have no bundled *_break.wav. Reuse that layer's collapse WAV,
   * played shorter, lighter, and voice-capped so rapid breaks do not stack.
   * Full layer collapse still uses playDecodedOneShot on the same file.
   */
  private playBreakFromCollapse(norm: string, slotVol: number, jitter: number): boolean {
    if (!norm.endsWith("_break")) return false;
    const collapseKey = `${norm.slice(0, -"_break".length)}_collapse`;
    const urls = bundledSoundUrls(collapseKey);
    if (urls.length === 0) return false;
    if (this.activeBreakVoices >= MAX_BREAK_VOICES) return true;

    const url = urls[0];
    const cached = this.decodedUrlCache.get(url);
    if (cached) {
      this.playCollapseSnippetAsBreak(cached, slotVol, jitter, false);
      return true;
    }

    this.activeBreakVoices++;
    void this.loadUrlBuffer(url, false, true).then((dec) => {
      if (!dec || this.muted) {
        this.activeBreakVoices = Math.max(0, this.activeBreakVoices - 1);
        if (!dec) {
          this.playProceduralSlot(norm, 0, slotVol, 1.1 + Math.random() * 0.3, jitter);
        }
        return;
      }
      this.playCollapseSnippetAsBreak(dec, slotVol, jitter, true);
    });
    return true;
  }

  private playCollapseSnippetAsBreak(
    decoded: DecodedVariant,
    slotVolume: number,
    gainJitter: number,
    alreadyCounted: boolean
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.muted) {
      if (alreadyCounted) this.activeBreakVoices = Math.max(0, this.activeBreakVoices - 1);
      return;
    }
    if (!alreadyCounted) {
      if (this.activeBreakVoices >= MAX_BREAK_VOICES) return;
      this.activeBreakVoices++;
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const rate = 1.1 + Math.random() * 0.3;
    const hold = BREAK_FROM_COLLAPSE_HOLD_SEC;
    const fade = BREAK_FROM_COLLAPSE_FADE_SEC;
    const now = ctx.currentTime;
    const peak = clamp(
      decoded.normGain * slotVolume * BREAK_FROM_COLLAPSE_GAIN * gainJitter,
      0,
      2.5
    );

    const src = ctx.createBufferSource();
    src.buffer = decoded.buffer;
    src.playbackRate.value = rate;

    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0001, peak), now);
    g.gain.setValueAtTime(Math.max(0.0001, peak), now + Math.max(0, hold - fade));
    g.gain.linearRampToValueAtTime(0.0001, now + hold);

    src.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    try {
      src.stop(now + hold + 0.02);
    } catch {
      // ignore
    }

    src.onended = () => {
      this.activeBreakVoices = Math.max(0, this.activeBreakVoices - 1);
      src.disconnect();
      g.disconnect();
    };
  }

  public playTap(layer: LayerKey) {
    this.playRandomForSlot(layer === "core" ? "crystal_tap" : `${layer}_tap`);
  }

  public playBreak(layer: LayerKey) {
    if (layer === "core") {
      this.playCoreReveal();
      return;
    }
    this.playRandomForSlot(`${layer}_break`);
  }

  public playCollapse(layer: LayerKey) {
    if (layer === "core") {
      this.playCoreReveal();
      return;
    }
    this.playRandomForSlot(`${layer}_collapse`);
  }

  public playCoreReveal() {
    this.playRandomForSlot("core_reveal");
  }

  public playUiEvent(slotKey: string) {
    this.playRandomForSlot(slotKey);
  }

  // ============================================================================
  // SOFT LOOPING BRUSH SOUND WHILE DRAWING (paint_dab slot, -8 dB loop level)
  // ============================================================================

  public setBrushLoopActive(active: boolean) {
    if (active === this.brushActive) return;
    this.brushActive = active;
    this.brushToken += 1;
    const token = this.brushToken;

    if (!active) {
      if (this.brushStopper) {
        this.brushStopper();
        this.brushStopper = null;
      }
      this.brushGainNode = null;
      return;
    }

    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx || !this.masterGain) return;
    this.preloadSlotBuffers();

    const slot = this.slotsMap.get("paint_dab");
    const slotVol = this.getSlotVolume("paint_dab");
    const uploaded = slot?.variants ?? [];

    const startCrossfaded = (buffer: AudioBuffer, normGain: number) => {
      if (!this.brushActive || token !== this.brushToken || this.muted || !this.ctx || !this.masterGain) {
        return;
      }
      if (this.brushStopper) {
        this.brushStopper();
        this.brushStopper = null;
      }
      const slotG = this.ctx.createGain();
      slotG.gain.value = clamp(normGain * slotVol * 0.72, 0.001, 2.0);
      slotG.connect(this.masterGain);
      this.brushGainNode = slotG;
      this.brushStopper = this.startCrossfadeLoop(buffer, slotG);
    };

    const startBundledBrush = () => {
      const bundled = bundledSoundUrls("paint_dab");
      if (bundled.length === 0) {
        if (this.brushLoopBuffer) startCrossfaded(this.brushLoopBuffer, 1.0);
        return;
      }
      const cachedBundled = this.decodedUrlCache.get(bundled[0]);
      if (cachedBundled) {
        startCrossfaded(cachedBundled.buffer, cachedBundled.normGain);
        return;
      }
      void this.loadUrlBuffer(bundled[0], true, true).then((dec) => {
        if (dec) startCrossfaded(dec.buffer, dec.normGain);
        else if (this.brushLoopBuffer) startCrossfaded(this.brushLoopBuffer, 1.0);
      });
    };

    if (uploaded.length > 0) {
      const picked = this.pickNonRepeating(
        "paint_dab",
        uploaded.map((v) => ({ id: `up:${v.id}`, meta: v }))
      );
      const cached = this.decodedCache.get(picked.meta.id);
      if (cached) {
        startCrossfaded(cached.buffer, cached.normGain);
        return;
      }
      void this.loadVariantBuffer(picked.meta, true).then((dec) => {
        if (dec) startCrossfaded(dec.buffer, dec.normGain);
        else startBundledBrush();
      });
      return;
    }

    startBundledBrush();
  }

  private startCrossfadeLoop(buffer: AudioBuffer, dest: AudioNode): () => void {
    const ctx = this.ctx;
    if (!ctx) return () => {};
    const xfade = 0.05;
    const dur = Math.max(buffer.duration, xfade * 2 + 0.05);
    let stopped = false;
    let timer: number | null = null;
    let nextAt = ctx.currentTime;
    const sources: AudioBufferSourceNode[] = [];
    const gains: GainNode[] = [];

    const spawn = () => {
      if (stopped || !this.ctx) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const g = this.ctx.createGain();
      const t = Math.max(this.ctx.currentTime, nextAt);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(1, t + xfade);
      const fadeOutAt = t + dur - xfade;
      g.gain.setValueAtTime(1, Math.max(t + xfade, fadeOutAt));
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      src.connect(g);
      g.connect(dest);
      src.start(t);
      try {
        src.stop(t + dur + 0.02);
      } catch {
        // ignore
      }
      sources.push(src);
      gains.push(g);
      nextAt = t + dur - xfade;
      const waitMs = Math.max(20, (nextAt - this.ctx.currentTime - 0.03) * 1000);
      timer = window.setTimeout(spawn, waitMs);
    };
    spawn();

    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      const t = this.ctx?.currentTime ?? 0;
      for (const g of gains) {
        try {
          g.gain.cancelScheduledValues(t);
          g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t);
          g.gain.linearRampToValueAtTime(0.0001, t + 0.08);
        } catch {
          // ignore
        }
      }
      for (const src of sources) {
        try {
          src.stop(t + 0.1);
        } catch {
          // ignore
        }
      }
    };
  }

  // ============================================================================
  // AMBIENT LAYER LOOP (-8 dB quieter than one-shots)
  // ============================================================================

  public setAmbientLayer(layer: LayerKey | null) {
    if (this.currentAmbientLayer === layer) return;
    this.currentAmbientLayer = layer;
    this.stopAmbient();
    if (layer && !this.muted) {
      this.startAmbient(layer);
    }
  }

  private stopAmbient() {
    if (this.ambientStopper) {
      this.ambientStopper();
      this.ambientStopper = null;
    }
    this.ambientGainNode = null;
  }

  private startAmbient(layer: LayerKey) {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || this.muted) return;
    if (ctx.state === "suspended") {
      ctx
        .resume()
        .then(() => {
          if (this.ctx?.state === "running" && this.currentAmbientLayer === layer && !this.muted) {
            this.startAmbient(layer);
          }
        })
        .catch(() => {});
      return;
    }

    this.preloadSlotBuffers();

    const slotKey = `${layer}_ambient_loop`;
    const slotVol = this.getSlotVolume(slotKey);
    const uploaded = this.slotsMap.get(slotKey)?.variants ?? [];

    const startFileLoop = (buffer: AudioBuffer, normGain: number) => {
      if (this.currentAmbientLayer !== layer || this.muted || !this.ctx || !this.masterGain) return;
      this.stopAmbient();
      const now = this.ctx.currentTime;
      const normG = this.ctx.createGain();
      normG.gain.value = normGain;
      const slotG = this.ctx.createGain();
      slotG.gain.setValueAtTime(0.0001, now);
      slotG.gain.linearRampToValueAtTime(slotVol, now + 0.6);
      normG.connect(slotG);
      slotG.connect(this.masterGain);
      this.ambientGainNode = slotG;
      const stopLoop = this.startCrossfadeLoop(buffer, normG);
      this.ambientStopper = () => {
        try {
          const t = this.ctx?.currentTime ?? 0;
          slotG.gain.cancelScheduledValues(t);
          slotG.gain.linearRampToValueAtTime(0.0001, t + 0.35);
        } catch {
          // ignore
        }
        stopLoop();
      };
    };

    const startBundled = (): boolean => {
      const bundled = bundledSoundUrls(slotKey);
      if (bundled.length === 0) return false;
      const cached = this.decodedUrlCache.get(bundled[0]);
      if (cached) {
        startFileLoop(cached.buffer, cached.normGain);
        return true;
      }
      void this.loadUrlBuffer(bundled[0], true, true).then((dec) => {
        if (dec) startFileLoop(dec.buffer, dec.normGain);
        else this.startProceduralAmbient(layer, slotVol);
      });
      return true;
    };

    if (uploaded.length > 0) {
      const picked = this.pickNonRepeating(
        slotKey,
        uploaded.map((v) => ({ id: `up:${v.id}`, meta: v }))
      );
      const cached = this.decodedCache.get(picked.meta.id);
      if (cached) {
        startFileLoop(cached.buffer, cached.normGain);
        return;
      }
      void this.loadVariantBuffer(picked.meta, true).then((dec) => {
        if (dec) startFileLoop(dec.buffer, dec.normGain);
        else if (!startBundled()) this.startProceduralAmbient(layer, slotVol);
      });
      return;
    }

    if (startBundled()) return;

    this.startProceduralAmbient(layer, slotVol);
  }

  private startProceduralAmbient(layer: LayerKey, slotVol: number) {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || this.muted) return;
    if (this.currentAmbientLayer !== layer) return;

    const now = ctx.currentTime;
    const baseFreqs: Record<LayerKey, [number, number]> = {
      glass: [220, 330],
      ice: [196, 293.66],
      stone: [98, 146.83],
      metal: [130.81, 196],
      crystal: [261.63, 392],
      core: [174.61, 261.63],
    };
    const [f1, f2] = baseFreqs[layer];

    this.stopAmbient();

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.value = f1;
    osc2.frequency.value = f2;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 520;

    const baseG = ctx.createGain();
    baseG.gain.value = 0.045 * LOOP_ATTENUATION_LINEAR;

    const slotG = ctx.createGain();
    slotG.gain.setValueAtTime(0.0001, now);
    slotG.gain.linearRampToValueAtTime(slotVol, now + 0.7);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(baseG);
    baseG.connect(slotG);
    slotG.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);

    this.ambientGainNode = slotG;
    this.ambientStopper = () => {
      try {
        const t = this.ctx?.currentTime ?? 0;
        slotG.gain.cancelScheduledValues(t);
        slotG.gain.linearRampToValueAtTime(0.0001, t + 0.3);
        osc1.stop(t + 0.35);
        osc2.stop(t + 0.35);
      } catch {
        // ignore
      }
    };
  }

  // ============================================================================
  // MULTI-VARIANT PROCEDURAL SYNTHESIS
  // ============================================================================

  private trackVoice(durationSec: number) {
    this.activeVoices++;
    window.setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil(durationSec * 1000) + 30);
  }

  private playProceduralSlot(
    slotKey: string,
    variantIdx: number,
    slotVol: number,
    pitch: number,
    jitter: number
  ) {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;

    const vol = clamp(slotVol * jitter, 0, 2.5);
    if (vol <= 0.001) return;

    if (slotKey.endsWith("_tap")) {
      this.synthTap(ctx, master, slotKey.replace("_tap", "") as LayerKey, variantIdx, vol, pitch);
      return;
    }
    if (slotKey.endsWith("_break")) {
      this.synthBreak(ctx, master, slotKey.replace("_break", "") as LayerKey, variantIdx, vol, pitch);
      return;
    }
    if (slotKey.endsWith("_collapse")) {
      this.synthCollapse(ctx, master, slotKey.replace("_collapse", "") as LayerKey, variantIdx, vol, pitch);
      return;
    }
    if (slotKey.endsWith("_ambient_loop")) {
      this.synthAmbientPreview(ctx, master, slotKey.replace("_ambient_loop", "") as LayerKey, vol);
      return;
    }
    if (slotKey === "paint_dab") {
      this.synthBrushPreview(ctx, master, variantIdx, vol, pitch);
      return;
    }
    this.synthEvent(ctx, master, slotKey, variantIdx, vol, pitch);
  }

  private synthTap(
    ctx: AudioContext,
    dest: AudioNode,
    layer: LayerKey,
    v: number,
    vol: number,
    pitch: number
  ) {
    const now = ctx.currentTime;
    const vDetune = [0.94, 1.0, 1.06, 1.13][v % 4];
    const p = pitch * vDetune;
    this.trackVoice(0.18);

    if (layer === "glass") {
      const f = [1520, 1740, 1980, 2240][v % 4] * p;
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc.type = "sine";
      osc2.type = v % 2 === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(f, now);
      osc2.frequency.setValueAtTime(f * (1.48 + (v % 3) * 0.08), now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.24 * vol, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

      osc.connect(g);
      osc2.connect(g);
      g.connect(dest);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 0.12);
      osc2.stop(now + 0.12);
      return;
    }

    if (layer === "ice") {
      const f = [980, 1140, 1280, 860][v % 4] * p;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.65, now + 0.085);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.22 * vol, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.1);
      this.burstNoise(ctx, dest, 3200 + v * 350, 0.045, 0.11 * vol);
      return;
    }

    if (layer === "stone") {
      const f = [195, 225, 175, 245][v % 4] * p;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(68 * p, now + 0.085);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.32 * vol, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.1);
      this.burstNoise(ctx, dest, 760 + v * 120, 0.055, 0.16 * vol);
      return;
    }

    if (layer === "metal") {
      const base = [430, 495, 555, 395][v % 4] * p;
      const ratios = [1, 1.54, 2.28];
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18 * vol, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      g.connect(dest);
      for (const r of ratios) {
        const osc = ctx.createOscillator();
        osc.type = r === 1 ? "triangle" : "sine";
        osc.frequency.setValueAtTime(base * r, now);
        osc.connect(g);
        osc.start(now);
        osc.stop(now + 0.2);
      }
      return;
    }

    const f = [1180, 1340, 1510, 1680][v % 4] * p;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc.type = "sine";
    osc2.type = "sine";
    osc.frequency.setValueAtTime(f, now);
    osc2.frequency.setValueAtTime(f * 1.5, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22 * vol, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(g);
    osc2.connect(g);
    g.connect(dest);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.18);
    osc2.stop(now + 0.18);
  }

  private synthBreak(
    ctx: AudioContext,
    dest: AudioNode,
    layer: LayerKey,
    v: number,
    vol: number,
    pitch: number
  ) {
    const now = ctx.currentTime;
    const vScale = [0.93, 1.0, 1.07, 1.14][v % 4] * pitch;
    this.trackVoice(0.32);

    if (layer === "glass") {
      this.burstNoise(ctx, dest, 4600 * vScale, 0.15, 0.22 * vol);
      [1900, 2480, 3100].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f * vScale, now + idx * 0.018);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14 * vol, now + idx * 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.018 + 0.14);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.018);
        osc.stop(now + idx * 0.018 + 0.15);
      });
      return;
    }

    if (layer === "ice") {
      this.burstNoise(ctx, dest, 2800 * vScale, 0.17, 0.24 * vol);
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(920 * vScale, now);
      osc.frequency.exponentialRampToValueAtTime(280 * vScale, now + 0.14);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1800 * vScale;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    if (layer === "stone") {
      this.burstNoise(ctx, dest, 540 * vScale, 0.22, 0.28 * vol);
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(160 * vScale, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.21);
      return;
    }

    if (layer === "metal") {
      this.burstNoise(ctx, dest, 1800 * vScale, 0.14, 0.2 * vol);
      [340, 560, 890].forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f * vScale, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.85 * vScale, now + 0.26);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.13 * vol, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
        osc.connect(g);
        g.connect(dest);
        osc.start(now);
        osc.stop(now + 0.29);
      });
      return;
    }

    this.burstNoise(ctx, dest, 3800 * vScale, 0.15, 0.16 * vol);
    [1046.5, 1318.5, 1568, 2093].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f * vScale, now + idx * 0.022);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14 * vol, now + idx * 0.022);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.022 + 0.25);
      osc.connect(g);
      g.connect(dest);
      osc.start(now + idx * 0.022);
      osc.stop(now + idx * 0.022 + 0.26);
    });
  }

  private synthCollapse(
    ctx: AudioContext,
    dest: AudioNode,
    layer: LayerKey,
    v: number,
    vol: number,
    pitch: number
  ) {
    const now = ctx.currentTime;
    const shift = (v % 2 === 0 ? 1 : 1.05) * pitch;
    this.trackVoice(0.55);
    this.burstNoise(ctx, dest, layer === "stone" ? 600 : 2600, 0.45, 0.28 * vol);
    const sub = ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.setValueAtTime(140 * shift, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.48);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
    sub.connect(g);
    g.connect(dest);
    sub.start(now);
    sub.stop(now + 0.54);
  }

  private synthAmbientPreview(
    ctx: AudioContext,
    dest: AudioNode,
    layer: LayerKey,
    vol: number
  ) {
    const now = ctx.currentTime;
    const freqMap: Record<LayerKey, number> = {
      glass: 220,
      ice: 196,
      stone: 98,
      metal: 130.8,
      crystal: 261.6,
      core: 174.6,
    };
    this.trackVoice(0.7);
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = freqMap[layer] ?? 220;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14 * LOOP_ATTENUATION_LINEAR * vol, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.68);
  }

  private synthBrushPreview(
    ctx: AudioContext,
    dest: AudioNode,
    v: number,
    vol: number,
    pitch: number
  ) {
    if (!this.brushLoopBuffer) return;
    const now = ctx.currentTime;
    this.trackVoice(0.45);
    const src = ctx.createBufferSource();
    src.buffer = this.brushLoopBuffer;
    src.playbackRate.value = pitch * (0.95 + (v % 3) * 0.05);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol * 0.8, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    src.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + 0.44);
  }

  private synthEvent(
    ctx: AudioContext,
    dest: AudioNode,
    slotKey: string,
    v: number,
    vol: number,
    pitch: number
  ) {
    const now = ctx.currentTime;
    const p = pitch * (v % 2 === 0 ? 1 : 1.04);
    this.trackVoice(0.45);

    if (slotKey === "core_reveal") {
      [261.63, 329.63, 392, 523.25, 659.25].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f * p, now + idx * 0.07);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now + idx * 0.07);
        g.gain.linearRampToValueAtTime(0.16 * vol, now + idx * 0.07 + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 1.1);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 1.15);
      });
      return;
    }

    if (slotKey === "shockwave_hit" || slotKey === "blast_hit") {
      this.burstNoise(ctx, dest, 480 * p, 0.25, 0.26 * vol);
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(240 * p, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.28);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      osc.connect(lp);
      lp.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.32);
      return;
    }

    if (slotKey === "chisel_activate" || slotKey === "sweep_activate") {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(760 * p, now);
      osc.frequency.exponentialRampToValueAtTime(1420 * p, now + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.24 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.15);
      return;
    }

    if (slotKey === "surge_start") {
      [330, 440, 554.37, 659.25].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f * p, now + idx * 0.055);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18 * vol, now + idx * 0.055);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.055 + 0.35);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.055);
        osc.stop(now + idx * 0.055 + 0.36);
      });
      return;
    }

    if (slotKey === "stamp_placed") {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(220 * p, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + 0.12);
      return;
    }

    if (
      slotKey === "workshop_success" ||
      slotKey === "kind_link_opened" ||
      slotKey === "shar_link_opened" ||
      slotKey === "powerup_buy" ||
      slotKey === "refuel_success" ||
      slotKey === "secret_reveal" ||
      slotKey === "gem_collected" ||
      slotKey === "prize_draw" ||
      slotKey === "prize_winner"
    ) {
      const chord = slotKey === "powerup_buy" ? [440, 554.37, 659.25] : [523.25, 659.25, 783.99];
      chord.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f * p, now + idx * 0.05);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.17 * vol, now + idx * 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.05 + 0.24);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.05);
        osc.stop(now + idx * 0.05 + 0.25);
      });
      return;
    }

    if (slotKey === "layer_revealed") {
      [293.66, 440, 587.33].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f * p, now + idx * 0.07);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18 * vol, now + idx * 0.07);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.45);
        osc.connect(g);
        g.connect(dest);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.46);
      });
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime((720 + (v % 3) * 70) * p, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14 * vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  private burstNoise(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    duration: number,
    gainPeak: number
  ) {
    if (!this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = clamp(freq, 120, 12000);
    filter.Q.value = 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(now, Math.random() * 0.5, duration + 0.02);
  }
}

export const soundEngine = new SharSoundEngine();
