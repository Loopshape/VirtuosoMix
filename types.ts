export type DeckId = 'A' | 'B';

export type CrossfaderCurve = 'linear' | 'constantPower' | 'exponential';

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
  cues: (number | null)[];
  bpm: number | null; // Added for BPM detection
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

export interface PlaylistItem {
  id: string; // Unique identifier for the track
  file: File;
  title: string;
  duration: number;
  bpm: number | null;
}
