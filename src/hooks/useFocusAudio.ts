import { useEffect } from 'react';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import {
  applyAmbientSound,
  disposeFocusAudio,
  type FocusSoundscape,
} from '@/features/focus/utils/focusAudio';

export interface UseFocusAudioResult {
  soundscape: FocusSoundscape;
  volume: number;
  muted: boolean;
  isPlaying: boolean;
  stopSoundOnEnd: boolean;
  setSoundscape: (soundscape: FocusSoundscape) => void;
  setVolume: (volume: number) => void;
  toggleMuted: () => void;
  setStopSoundOnEnd: (enabled: boolean) => void;
}

/**
 * Connects React components to the offline Focus Web Audio engine and
 * persisted audio preferences. Pass `manageLifecycle: true` once at the shell
 * root so playback persists across routes and disposes cleanly on unmount.
 */
export function useFocusAudio(options?: {
  manageLifecycle?: boolean;
}): UseFocusAudioResult {
  const manageLifecycle = options?.manageLifecycle ?? false;

  const soundscape = useFocusStore((s) => s.soundscape);
  const volume = useFocusStore((s) => s.soundVolume);
  const muted = useFocusStore((s) => s.soundMuted);
  const stopSoundOnEnd = useFocusStore((s) => s.stopSoundOnEnd);
  const setSoundscape = useFocusStore((s) => s.setSoundscape);
  const setVolume = useFocusStore((s) => s.setSoundVolume);
  const toggleMuted = useFocusStore((s) => s.toggleSoundMuted);
  const setStopSoundOnEnd = useFocusStore((s) => s.setStopSoundOnEnd);

  useEffect(() => {
    if (!manageLifecycle) return;
    applyAmbientSound({ soundscape, volume, muted });
  }, [manageLifecycle, soundscape, volume, muted]);

  useEffect(() => {
    if (!manageLifecycle) return;
    return () => {
      disposeFocusAudio();
    };
  }, [manageLifecycle]);

  return {
    soundscape,
    volume,
    muted,
    isPlaying: soundscape !== 'off' && !muted && volume > 0,
    stopSoundOnEnd,
    setSoundscape,
    setVolume,
    toggleMuted,
    setStopSoundOnEnd,
  };
}
