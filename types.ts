export type DeckId = 'A' | 'B';

export interface DeckState {
  id: DeckId;
  file: File | null;
  url: string | null;
  title: string;
  artist: string;
  duration: number;
  currentTime: number;
  isPlaying: boolean;
  playbackRate: number; // Pitch/Speed
  volume: number; // Channel Fader
  gain: number; // Crossfader calculated gain
  filters: {
    high: number;
    mid: number;
    low: number;
  };
  cues: number[];
}

export interface AudioEngine {
  context: AudioContext;
  masterGain: GainNode;
}

export interface AutomixState {
  active: boolean;
  transitioning: boolean;
  nextDeck: DeckId | null;
}
