import type { LayerKey } from "@shared/strata";

interface UploadedSlotMeta {
  slotKey: string;
  audioUrl: string;
  fileName: string;
}

const MAX_SIMULTANEOUS_VOICES = 8;

class StrataSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private activeVoices = 0;
  private recentBreakTimestamps: number[] = [];
  private muted = false;
  private masterVolume = 0.85;
  private uploadedSlots: Record<string, UploadedSlotMeta> = {};
  private decodedCache = new Map<string, AudioBuffer>();
  private loadingPromises = new Map<string, Promise<AudioBuffer | null>>();
  private currentAmbientLayer: LayerKey | null = null;
  private ambientStopper: (() => void) | null = null;
  private slotsLoaded = false;

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : this.masterVolume,
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === "running");
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.05);
    }
  }

  /**
   * Unlock AudioContext on first user gesture (required on iOS Safari).
   */
  public unlock(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.16;
      this.ambientGain.connect(this.masterGain);
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (!this.slotsLoaded) {
      void this.refreshUploadedSlots();
    }
    return this.ctx;
  }

  public async refreshUploadedSlots(): Promise<void> {
    this.slotsLoaded = true;
    try {
      const res = await fetch("/api/strata/sounds", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.slots) {
        this.uploadedSlots = data.slots;
        this.decodedCache.clear();
        if (this.ctx) {
          for (const slotKey of Object.keys(this.uploadedSlots)) {
            void this.getDecodedSlot(slotKey);
          }
        }
      }
    } catch {
      // Fallback to WebAudio synth silently
    }
  }

  private async getDecodedSlot(slotKey: string): Promise<AudioBuffer | null> {
    const meta = this.uploadedSlots[slotKey];
    if (!meta || !this.ctx) return null;
    const cached = this.decodedCache.get(slotKey);
    if (cached) return cached;
    const existing = this.loadingPromises.get(slotKey);
    if (existing) return existing;

    const p = (async () => {
      try {
        const res = await fetch(meta.audioUrl);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        if (!this.ctx) return null;
        const buf = await this.ctx.decodeAudioData(arr.slice(0));
        this.decodedCache.set(slotKey, buf);
        return buf;
      } catch {
        return null;
      } finally {
        this.loadingPromises.delete(slotKey);
      }
    })();

    this.loadingPromises.set(slotKey, p);
    return p;
  }

  private computeDuckFactor(): number {
    const now = performance.now();
    this.recentBreakTimestamps = this.recentBreakTimestamps.filter((t) => now - t < 100);
    this.recentBreakTimestamps.push(now);
    const count = this.recentBreakTimestamps.length;
    if (count <= 1) return 1.0;
    return Math.max(0.32, 1 / Math.sqrt(count));
  }

  private randomPitch(): number {
    return 0.95 + Math.random() * 0.1; // +/- 5%
  }

  private playBuffer(buf: AudioBuffer, gainScale = 1, pitch = 1): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    if (this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return false;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = pitch;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.max(0.05, Math.min(1.2, gainScale));
    src.connect(gain);
    gain.connect(this.masterGain);

    this.activeVoices++;
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      src.disconnect();
      gain.disconnect();
    };
    src.start();
    return true;
  }

  public async playSlotDirect(slotKey: string, gainScale = 0.85) {
    const ctx = this.unlock();
    if (!ctx || this.muted) return;
    const buf = await this.getDecodedSlot(slotKey);
    if (buf) {
      this.playBuffer(buf, gainScale, this.randomPitch());
      return;
    }
    this.playSynthForSlot(slotKey, gainScale);
  }

  public playTap(layer: LayerKey) {
    const ctx = this.unlock();
    if (!ctx || this.muted || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    const variant = Math.floor(Math.random() * 3) + 1;
    const key = layer === "core" ? "crystal_tap_1" : `${layer}_tap_${variant}`;
    const meta = this.uploadedSlots[key];
    if (meta) {
      const cached = this.decodedCache.get(key);
      if (cached) {
        this.playBuffer(cached, 0.72, this.randomPitch());
        return;
      }
      void this.getDecodedSlot(key);
    }
    this.playSynthTap(layer, 0.68);
  }

  public playBreak(layer: LayerKey) {
    const ctx = this.unlock();
    if (!ctx || this.muted || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    const duck = this.computeDuckFactor();
    const variant = Math.floor(Math.random() * 3) + 1;
    const key = layer === "core" ? "core_reveal" : `${layer}_break_${variant}`;
    const meta = this.uploadedSlots[key];
    if (meta) {
      const cached = this.decodedCache.get(key);
      if (cached) {
        this.playBuffer(cached, 0.9 * duck, this.randomPitch());
        return;
      }
      void this.getDecodedSlot(key);
    }
    this.playSynthBreak(layer, 0.85 * duck);
  }

  public playCollapse(layer: LayerKey) {
    const ctx = this.unlock();
    if (!ctx || this.muted) return;
    // Short low rumble first, then delayed collapse flourish
    this.playLowRumble(0.22);
    const key = `${layer}_collapse`;
    window.setTimeout(() => {
      if (this.muted) return;
      const cached = this.decodedCache.get(key);
      if (cached) {
        this.playBuffer(cached, 0.95, 1);
      } else {
        void this.getDecodedSlot(key);
        this.playSynthCollapse(layer);
      }
    }, 170);
  }

  public playCoreReveal() {
    const ctx = this.unlock();
    if (!ctx || this.muted) return;
    const cached = this.decodedCache.get("core_reveal");
    if (cached) {
      this.playBuffer(cached, 1.0, 1);
      return;
    }
    void this.getDecodedSlot("core_reveal");
    this.playSynthCoreReveal();
  }

  public playUiEvent(
    slot:
      | "powerup_buy"
      | "surge_start"
      | "ui_tick"
      | "workshop_success"
      | "graffiti_stroke"
      | "chisel_activate"
      | "shockwave_hit"
      | "paint_dab"
      | "stamp_placed"
      | "kind_link_opened"
      | "layer_revealed"
  ) {
    const ctx = this.unlock();
    if (!ctx || this.muted) return;
    const cached = this.decodedCache.get(slot);
    if (cached) {
      const vol =
        slot === "graffiti_stroke" || slot === "ui_tick" || slot === "paint_dab" ? 0.48 : 0.78;
      this.playBuffer(cached, vol, this.randomPitch());
      return;
    }
    void this.getDecodedSlot(slot);
    this.playSynthForSlot(
      slot,
      slot === "graffiti_stroke" || slot === "paint_dab" ? 0.45 : 0.72
    );
  }

  /**
   * Crossfade ambient layer loop when layer changes.
   * Deeper layers feel lower, Crystal layer brighter.
   */
  public setAmbientLayer(layer: LayerKey | null) {
    if (layer === this.currentAmbientLayer) return;
    this.currentAmbientLayer = layer;
    if (this.ambientStopper) {
      this.ambientStopper();
      this.ambientStopper = null;
    }
    if (!layer || !this.ctx || !this.ambientGain || this.muted) return;

    const ctx = this.ctx;
    const target = this.ambientGain;
    const slotKey = `${layer}_ambient_loop`;

    const startDrone = () => {
      const freqs: Record<LayerKey, [number, number]> = {
        glass: [220, 330],
        ice: [196, 293.66],
        stone: [98, 146.83],
        metal: [82.41, 123.47],
        crystal: [261.63, 392.0],
        core: [174.61, 261.63],
      };
      const [f1, f2] = freqs[layer];
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.32, ctx.currentTime + 1.1);

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = layer === "crystal" || layer === "glass" ? 950 : 380;

      const osc1 = ctx.createOscillator();
      osc1.type = "sine";
      osc1.frequency.value = f1;
      const osc2 = ctx.createOscillator();
      osc2.type = "triangle";
      osc2.frequency.value = f2;
      osc2.detune.value = 4;

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(g);
      g.connect(target);
      osc1.start();
      osc2.start();

      return () => {
        try {
          const now = ctx.currentTime;
          g.gain.cancelScheduledValues(now);
          g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
          window.setTimeout(() => {
            try {
              osc1.stop();
              osc2.stop();
              osc1.disconnect();
              osc2.disconnect();
              filter.disconnect();
              g.disconnect();
            } catch {
              // ignore
            }
          }, 900);
        } catch {
          // ignore
        }
      };
    };

    if (this.uploadedSlots[slotKey]) {
      void this.getDecodedSlot(slotKey).then((buf) => {
        if (this.currentAmbientLayer !== layer || !this.ctx || !this.ambientGain) return;
        if (!buf) {
          this.ambientStopper = startDrone();
          return;
        }
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.65, this.ctx.currentTime + 1.0);
        src.connect(g);
        g.connect(this.ambientGain);
        src.start();
        this.ambientStopper = () => {
          try {
            const now = this.ctx!.currentTime;
            g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
            g.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
            window.setTimeout(() => {
              try {
                src.stop();
                src.disconnect();
                g.disconnect();
              } catch {
                // ignore
              }
            }, 900);
          } catch {
            // ignore
          }
        };
      });
    } else {
      this.ambientStopper = startDrone();
    }
  }

  // ---- WebAudio Synth Placeholders ----

  private trackVoice(durationSec: number) {
    this.activeVoices++;
    window.setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil(durationSec * 1000) + 30);
  }

  private playNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    gainPeak: number
  ) {
    if (!this.ctx || !this.masterGain || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    const ctx = this.ctx;
    this.trackVoice(duration);
    const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.5);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.value = freq;
    flt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.masterGain);
    src.start();
  }

  private playSynthTap(layer: LayerKey, vol: number) {
    if (!this.ctx || !this.masterGain || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const p = this.randomPitch();
    this.trackVoice(0.18);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    if (layer === "glass") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(1680 * p, now);
      osc.frequency.exponentialRampToValueAtTime(1120 * p, now + 0.08);
      g.gain.setValueAtTime(0.28 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    } else if (layer === "ice") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1150 * p, now);
      osc.frequency.exponentialRampToValueAtTime(640 * p, now + 0.09);
      g.gain.setValueAtTime(0.24 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      this.playNoiseBurst(0.055, "highpass", 2800 * p, 1.2, 0.14 * vol);
    } else if (layer === "stone") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(195 * p, now);
      osc.frequency.exponentialRampToValueAtTime(72 * p, now + 0.09);
      g.gain.setValueAtTime(0.38 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      this.playNoiseBurst(0.06, "bandpass", 520 * p, 1.4, 0.18 * vol);
    } else if (layer === "metal") {
      osc.type = "square";
      osc.frequency.setValueAtTime(520 * p, now);
      osc.frequency.exponentialRampToValueAtTime(480 * p, now + 0.14);
      const flt = ctx.createBiquadFilter();
      flt.type = "bandpass";
      flt.frequency.value = 1850 * p;
      flt.Q.value = 6;
      g.gain.setValueAtTime(0.3 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      osc.connect(flt);
      flt.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.16);
      return;
    } else if (layer === "crystal") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(988 * p, now);
      osc.frequency.exponentialRampToValueAtTime(1480 * p, now + 0.14);
      g.gain.setValueAtTime(0.24 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    } else {
      // Core
      osc.type = "sine";
      osc.frequency.setValueAtTime(392 * p, now);
      osc.frequency.exponentialRampToValueAtTime(587.33 * p, now + 0.18);
      g.gain.setValueAtTime(0.32 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    }

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  private playSynthBreak(layer: LayerKey, vol: number) {
    if (!this.ctx || !this.masterGain || this.activeVoices >= MAX_SIMULTANEOUS_VOICES) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const p = this.randomPitch();
    this.trackVoice(0.35);

    if (layer === "glass") {
      this.playNoiseBurst(0.16, "highpass", 3600 * p, 1.5, 0.34 * vol);
      [2150, 2790, 3420].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(f * p, now + idx * 0.015);
        g.gain.setValueAtTime(0.14 * vol, now + idx * 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18 + idx * 0.02);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + idx * 0.015);
        o.stop(now + 0.22 + idx * 0.02);
      });
    } else if (layer === "ice") {
      this.playNoiseBurst(0.2, "bandpass", 2400 * p, 2.0, 0.36 * vol);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(1420 * p, now);
      o.frequency.exponentialRampToValueAtTime(420 * p, now + 0.18);
      g.gain.setValueAtTime(0.22 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(now);
      o.stop(now + 0.21);
    } else if (layer === "stone") {
      this.playNoiseBurst(0.24, "lowpass", 780 * p, 0.9, 0.42 * vol);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(150 * p, now);
      o.frequency.exponentialRampToValueAtTime(48 * p, now + 0.2);
      g.gain.setValueAtTime(0.45 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(now);
      o.stop(now + 0.23);
    } else if (layer === "metal") {
      this.playNoiseBurst(0.15, "bandpass", 4200 * p, 3.0, 0.28 * vol);
      [620, 935, 1390].forEach((f) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(f * p, now);
        const flt = ctx.createBiquadFilter();
        flt.type = "bandpass";
        flt.frequency.value = f * 1.4;
        flt.Q.value = 5;
        g.gain.setValueAtTime(0.18 * vol, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
        o.connect(flt);
        flt.connect(g);
        g.connect(this.masterGain!);
        o.start(now);
        o.stop(now + 0.3);
      });
    } else {
      // Crystal shimmer shatter
      [880, 1174.66, 1567.98, 2093].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(f * p, now + idx * 0.02);
        g.gain.setValueAtTime(0.14 * vol, now + idx * 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32 + idx * 0.02);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + idx * 0.02);
        o.stop(now + 0.35 + idx * 0.02);
      });
    }
  }

  private playLowRumble(duration: number) {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(76, now);
    o.frequency.exponentialRampToValueAtTime(38, now + duration);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    o.connect(g);
    g.connect(this.masterGain);
    o.start(now);
    o.stop(now + duration + 0.02);
  }

  private playSynthCollapse(layer: LayerKey) {
    this.playSynthBreak(layer, 1.0);
    window.setTimeout(() => this.playSynthBreak(layer, 0.72), 90);
    window.setTimeout(() => this.playSynthBreak(layer, 0.5), 190);
  }

  private playSynthCoreReveal() {
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Warm rising golden chord over 3.8s
    const chord = [196, 293.66, 392, 493.88, 587.33, 783.99];
    chord.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = i < 2 ? "sine" : "triangle";
      o.frequency.setValueAtTime(freq * 0.98, now);
      o.frequency.exponentialRampToValueAtTime(freq, now + 1.8);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.11, now + 1.4 + i * 0.1);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 3.9);
      o.connect(g);
      g.connect(this.masterGain!);
      o.start(now);
      o.stop(now + 4.0);
    });
  }

  private playSynthForSlot(slotKey: string, vol: number) {
    if (slotKey.endsWith("_collapse")) {
      this.playCollapse(slotKey.split("_")[0] as LayerKey);
      return;
    }
    if (slotKey.includes("_break_")) {
      this.playSynthBreak(slotKey.split("_")[0] as LayerKey, vol);
      return;
    }
    if (slotKey.includes("_tap_")) {
      this.playSynthTap(slotKey.split("_")[0] as LayerKey, vol);
      return;
    }
    if (slotKey === "core_reveal") {
      this.playSynthCoreReveal();
      return;
    }
    if (!this.ctx || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (slotKey === "graffiti_stroke") {
      this.playNoiseBurst(0.14, "bandpass", 1500, 1.1, 0.16 * vol);
      return;
    }
    if (slotKey === "paint_dab") {
      this.trackVoice(0.12);
      const p = this.randomPitch();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(520 * p, now);
      o.frequency.exponentialRampToValueAtTime(780 * p, now + 0.065);
      g.gain.setValueAtTime(0.18 * vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(now);
      o.stop(now + 0.09);
      this.playNoiseBurst(0.055, "bandpass", 2200 * p, 1.4, 0.1 * vol);
      return;
    }
    if (slotKey === "chisel_activate") {
      this.trackVoice(0.26);
      this.playNoiseBurst(0.09, "highpass", 3400, 2.2, 0.18 * vol);
      [980, 1480].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(f, now + idx * 0.04);
        o.frequency.exponentialRampToValueAtTime(f * 1.18, now + idx * 0.04 + 0.16);
        g.gain.setValueAtTime(0.2 * vol, now + idx * 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.04 + 0.2);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + idx * 0.04);
        o.stop(now + idx * 0.04 + 0.22);
      });
      return;
    }
    if (slotKey === "shockwave_hit") {
      this.trackVoice(0.45);
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(165, now);
      sub.frequency.exponentialRampToValueAtTime(38, now + 0.38);
      sg.gain.setValueAtTime(0.45 * vol, now);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      sub.connect(sg);
      sg.connect(this.masterGain);
      sub.start(now);
      sub.stop(now + 0.42);
      this.playNoiseBurst(0.22, "bandpass", 1200, 1.3, 0.28 * vol);
      return;
    }
    if (slotKey === "stamp_placed") {
      this.trackVoice(0.32);
      const thud = ctx.createOscillator();
      const tg = ctx.createGain();
      thud.type = "sine";
      thud.frequency.setValueAtTime(210, now);
      thud.frequency.exponentialRampToValueAtTime(84, now + 0.1);
      tg.gain.setValueAtTime(0.3 * vol, now);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      thud.connect(tg);
      tg.connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.13);
      [587.33, 880].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(f, now + 0.06 + idx * 0.06);
        g.gain.setValueAtTime(0.16 * vol, now + 0.06 + idx * 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24 + idx * 0.06);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + 0.06 + idx * 0.06);
        o.stop(now + 0.26 + idx * 0.06);
      });
      return;
    }
    if (slotKey === "kind_link_opened") {
      this.trackVoice(0.55);
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "triangle";
        o.frequency.setValueAtTime(f, now + idx * 0.075);
        g.gain.setValueAtTime(0.17 * vol, now + idx * 0.075);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.075 + 0.34);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + idx * 0.075);
        o.stop(now + idx * 0.075 + 0.36);
      });
      return;
    }
    if (slotKey === "layer_revealed") {
      this.trackVoice(0.75);
      [293.66, 440, 587.33, 880].forEach((f, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(f * 0.96, now + idx * 0.06);
        o.frequency.exponentialRampToValueAtTime(f, now + idx * 0.06 + 0.45);
        g.gain.setValueAtTime(0.0001, now + idx * 0.06);
        g.gain.exponentialRampToValueAtTime(0.15 * vol, now + idx * 0.06 + 0.14);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.65);
        o.connect(g);
        g.connect(this.masterGain!);
        o.start(now + idx * 0.06);
        o.stop(now + idx * 0.06 + 0.7);
      });
      return;
    }
    const notes =
      slotKey === "surge_start"
        ? [330, 440, 659.25, 880]
        : slotKey === "workshop_success" || slotKey === "powerup_buy"
        ? [523.25, 659.25, 783.99]
        : [740];
    notes.forEach((f, idx) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f, now + idx * 0.06);
      g.gain.setValueAtTime(0.18 * vol, now + idx * 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.06 + 0.18);
      o.connect(g);
      g.connect(this.masterGain!);
      o.start(now + idx * 0.06);
      o.stop(now + idx * 0.06 + 0.2);
    });
  }
}

export const soundEngine = new StrataSoundEngine();
