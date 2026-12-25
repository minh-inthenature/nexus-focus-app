/**
 * Zero-dependency offline Web Audio API engine for continuous, melody-free
 * ambient soundscapes (Rain, Forest, Brown Noise) and completion chime.
 */

export type FocusSoundscape = 'off' | 'rain' | 'forest' | 'brown';
export type FocusCompletionSound = 'chime' | 'piano' | 'off';

interface ActiveSoundGraph {
  readonly soundscape: Exclude<FocusSoundscape, 'off'>;
  readonly gainNode: GainNode;
  readonly stoppers: Array<() => void>;
  readonly nodes: AudioNode[];
}

const FADE_SECONDS = 0.3;

const BASE_GAIN_SCALE: Record<Exclude<FocusSoundscape, 'off'>, number> = {
  rain: 0.2,
  forest: 0.22,
  brown: 0.26,
};

let audioCtx: AudioContext | null = null;
let activeGraph: ActiveSoundGraph | null = null;
const cleanupTimers = new Set<number>();

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.65;
  return Math.max(0, Math.min(1, volume));
}

function getAudioContext(createIfMissing: boolean): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioCtx && audioCtx.state === 'closed') {
    audioCtx = null;
  }
  if (!audioCtx && createIfMissing) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

function createNoiseBuffer(
  ctx: AudioContext,
  variant: 'rain_base' | 'rain_droplets' | 'pink' | 'brown',
): AudioBuffer {
  const durationSeconds = 4;
  const sampleCount = ctx.sampleRate * durationSeconds;
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  let brown = 0;

  for (let i = 0; i < sampleCount; i += 1) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
    b6 = white * 0.115926;

    brown = (brown + 0.02 * white) / 1.02;

    if (variant === 'rain_droplets') {
      // Sparse soft high-frequency micro-impulses for organic raindrop texture
      const gate = Math.random() > 0.994 ? Math.random() * 0.45 : 0;
      data[i] = Math.max(-1, Math.min(1, white * gate));
    } else if (variant === 'brown') {
      data[i] = Math.max(-1, Math.min(1, brown * 1.15));
    } else if (variant === 'pink') {
      data[i] = Math.max(-1, Math.min(1, pink));
    } else {
      data[i] = Math.max(-1, Math.min(1, pink * 0.6 + brown * 0.45));
    }
  }

  // Smooth loop splice fade
  const fadeSamples = Math.min(2048, Math.floor(sampleCount / 8));
  for (let i = 0; i < fadeSamples; i += 1) {
    const weight = i / fadeSamples;
    data[i] =
      (data[i] ?? 0) * weight + (data[sampleCount - 1 - i] ?? 0) * (1 - weight);
  }

  return buffer;
}

function fadeOutAndTearDownGraph(graph: ActiveSoundGraph, ctx: AudioContext): void {
  const now = ctx.currentTime;
  try {
    graph.gainNode.gain.cancelScheduledValues(now);
    graph.gainNode.gain.setValueAtTime(graph.gainNode.gain.value, now);
    graph.gainNode.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
  } catch {
    // Ignore automation errors on teardown
  }

  const cleanup = () => {
    for (const stop of graph.stoppers) {
      try {
        stop();
      } catch {
        // Already stopped
      }
    }
    for (const node of graph.nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
  };

  if (typeof window !== 'undefined') {
    const timer = window.setTimeout(() => {
      cleanupTimers.delete(timer);
      cleanup();
    }, Math.round((FADE_SECONDS + 0.05) * 1000));
    cleanupTimers.add(timer);
  } else {
    cleanup();
  }
}

function buildSoundGraph(
  ctx: AudioContext,
  soundscape: Exclude<FocusSoundscape, 'off'>,
): ActiveSoundGraph {
  const now = ctx.currentTime;
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0, now);
  masterGain.connect(ctx.destination);

  const stoppers: Array<() => void> = [];
  const nodes: AudioNode[] = [masterGain];

  if (soundscape === 'rain') {
    const baseSource = ctx.createBufferSource();
    baseSource.buffer = createNoiseBuffer(ctx, 'rain_base');
    baseSource.loop = true;

    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 140;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 920;

    baseSource.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(masterGain);

    // Subtle organic raindrop texture
    const dropletSource = ctx.createBufferSource();
    dropletSource.buffer = createNoiseBuffer(ctx, 'rain_droplets');
    dropletSource.loop = true;

    const dropletBand = ctx.createBiquadFilter();
    dropletBand.type = 'bandpass';
    dropletBand.frequency.value = 2600;
    dropletBand.Q.value = 1.2;

    const dropletGain = ctx.createGain();
    dropletGain.gain.value = 0.22;

    dropletSource.connect(dropletBand);
    dropletBand.connect(dropletGain);
    dropletGain.connect(masterGain);

    baseSource.start(now);
    dropletSource.start(now);

    stoppers.push(() => baseSource.stop(), () => dropletSource.stop());
    nodes.push(
      baseSource,
      highpass,
      lowpass,
      dropletSource,
      dropletBand,
      dropletGain,
    );
  } else if (soundscape === 'forest') {
    const windSource = ctx.createBufferSource();
    windSource.buffer = createNoiseBuffer(ctx, 'pink');
    windSource.loop = true;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 520;
    bandpass.Q.value = 1.4;

    // Slow LFO swaying wind through leaves
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 180;

    lfo.connect(lfoDepth);
    lfoDepth.connect(bandpass.frequency);

    const floorLowpass = ctx.createBiquadFilter();
    floorLowpass.type = 'lowpass';
    floorLowpass.frequency.value = 1400;

    windSource.connect(bandpass);
    bandpass.connect(floorLowpass);
    floorLowpass.connect(masterGain);

    windSource.start(now);
    lfo.start(now);

    stoppers.push(() => windSource.stop(), () => lfo.stop());
    nodes.push(windSource, bandpass, lfo, lfoDepth, floorLowpass);
  } else {
    const brownSource = ctx.createBufferSource();
    brownSource.buffer = createNoiseBuffer(ctx, 'brown');
    brownSource.loop = true;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 250;
    lowpass.Q.value = 0.7;

    brownSource.connect(lowpass);
    lowpass.connect(masterGain);
    brownSource.start(now);

    stoppers.push(() => brownSource.stop());
    nodes.push(brownSource, lowpass);
  }

  return {
    soundscape,
    gainNode: masterGain,
    stoppers,
    nodes,
  };
}

/**
 * Applies soundscape selection, volume (`0..1`), and mute state smoothly with a
 * `300ms` linear ramp so starting, switching, or stopping never clicks.
 */
export function applyAmbientSound(params: {
  soundscape: FocusSoundscape;
  volume: number;
  muted: boolean;
}): void {
  const { soundscape, volume, muted } = params;
  const safeVol = clampVolume(volume);

  if (soundscape === 'off') {
    const ctx = getAudioContext(false);
    if (activeGraph && ctx) {
      const prev = activeGraph;
      activeGraph = null;
      fadeOutAndTearDownGraph(prev, ctx);
    } else {
      activeGraph = null;
    }
    return;
  }

  const ctx = getAudioContext(true);
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const targetGain = muted ? 0 : safeVol * BASE_GAIN_SCALE[soundscape];
    const now = ctx.currentTime;

    if (activeGraph && activeGraph.soundscape === soundscape) {
      activeGraph.gainNode.gain.cancelScheduledValues(now);
      activeGraph.gainNode.gain.setValueAtTime(
        activeGraph.gainNode.gain.value,
        now,
      );
      activeGraph.gainNode.gain.linearRampToValueAtTime(
        targetGain,
        now + FADE_SECONDS,
      );
      return;
    }

    if (activeGraph) {
      const prev = activeGraph;
      activeGraph = null;
      fadeOutAndTearDownGraph(prev, ctx);
    }

    const nextGraph = buildSoundGraph(ctx, soundscape);
    nextGraph.gainNode.gain.cancelScheduledValues(now);
    nextGraph.gainNode.gain.setValueAtTime(0, now);
    nextGraph.gainNode.gain.linearRampToValueAtTime(
      targetGain,
      now + FADE_SECONDS,
    );
    activeGraph = nextGraph;
  } catch {
    // Graceful no-op when audio playback is restricted
  }
}

/**
 * Tears down any active ambient audio graph and closes the shared AudioContext.
 */
export function disposeFocusAudio(): void {
  if (typeof window !== 'undefined') {
    for (const timer of cleanupTimers) {
      window.clearTimeout(timer);
    }
    cleanupTimers.clear();
  }

  if (activeGraph) {
    for (const stop of activeGraph.stoppers) {
      try {
        stop();
      } catch {
        // Ignore
      }
    }
    for (const node of activeGraph.nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    activeGraph = null;
  }

  if (audioCtx && audioCtx.state !== 'closed') {
    const ctxToClose = audioCtx;
    audioCtx = null;
    try {
      void ctxToClose.close().catch(() => undefined);
    } catch {
      // Ignore
    }
  } else {
    audioCtx = null;
  }
}

/**
 * Plays a gentle offline Web Audio completion alert (`chime`, soft `piano`
 * chord arpeggio, or silent `off`).
 */
export function playCompletionChime(
  sound: FocusCompletionSound = 'chime',
): void {
  if (sound === 'off') return;
  const ctx = getAudioContext(true);
  if (!ctx) return;

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;

    if (sound === 'piano') {
      // Warm soft-piano Cmaj7 arpeggio (triangle + sine harmonic blend)
      const notes = [
        { freq: 523.25, delay: 0, peak: 0.065, dur: 1.8 },
        { freq: 659.25, delay: 0.16, peak: 0.055, dur: 1.7 },
        { freq: 783.99, delay: 0.32, peak: 0.05, dur: 1.65 },
        { freq: 1046.5, delay: 0.5, peak: 0.04, dur: 2.0 },
      ];
      for (const note of notes) {
        const start = now + note.delay;
        const fund = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const gain = ctx.createGain();
        const filter = ctx.createBiquadFilter();

        fund.type = 'triangle';
        fund.frequency.setValueAtTime(note.freq, start);
        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(note.freq * 2, start);

        const overtoneGain = ctx.createGain();
        overtoneGain.gain.setValueAtTime(0.2, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1800, start);
        filter.frequency.exponentialRampToValueAtTime(600, start + note.dur);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(note.peak, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);

        fund.connect(filter);
        overtone.connect(overtoneGain);
        overtoneGain.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);

        fund.start(start);
        overtone.start(start);
        fund.stop(start + note.dur + 0.05);
        overtone.stop(start + note.dur + 0.05);
      }
      return;
    }

    const freqs = [528, 792];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      const peak = idx === 0 ? 0.08 : 0.045;
      const start = now + idx * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.4);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 1.45);
    });
  } catch {
    // Graceful no-op when audio playback is restricted
  }
}
