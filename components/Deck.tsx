import React, { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { Play, Pause, Square, Upload, FastForward, Rewind, Plus, Minus, RotateCcw } from 'lucide-react';
import ControlKnob from './ControlKnob';
import Visualizer from './Visualizer';
import { DeckId } from '../types';

interface DeckProps {
  id: DeckId;
  audioContext: AudioContext | null;
  masterGainNode: GainNode | null;
  crossfaderGain: number; // 0 to 1, calculated by parent
  automixActive: boolean;
  onTrackEnd: () => void;
  onTimeUpdate: (current: number, duration: number) => void;
  color: string;
}

export interface DeckHandle {
  play: () => void;
  pause: () => void;
  fadeIn: (duration: number) => void;
  fadeOut: (duration: number) => void;
  isPlaying: boolean;
  getDuration: () => number;
  getCurrentTime: () => number;
}

const Deck = forwardRef<DeckHandle, DeckProps>(({ 
  id, 
  audioContext, 
  masterGainNode, 
  crossfaderGain, 
  onTrackEnd, 
  onTimeUpdate,
  color 
}, ref) => {
  // State
  const [file, setFile] = useState<File | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1); // Internal channel fader
  
  // EQ State
  const [eqHigh, setEqHigh] = useState(0);
  const [eqMid, setEqMid] = useState(0);
  const [eqLow, setEqLow] = useState(0);

  // Audio Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const filtersRef = useRef<{ low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode } | null>(null);
  
  // UseImperativeHandle for Automix control
  useImperativeHandle(ref, () => ({
    play: () => {
      if (audioRef.current) {
        audioRef.current.play().catch(console.error);
        setIsPlaying(true);
      }
    },
    pause: () => {
      if (audioRef.current) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
    },
    fadeIn: (dur) => {
       // Logic handled by crossfader prop in parent usually, 
       // but we can animate internal volume if needed.
       // For this app, parent drives crossfaderGain.
    },
    fadeOut: (dur) => {
       // Parent drives crossfaderGain.
    },
    isPlaying,
    getDuration: () => duration,
    getCurrentTime: () => currentTime,
  }));

  // Initialize Audio Logic when File Loaded
  useEffect(() => {
    if (!file || !audioContext || !masterGainNode) return;

    // Create Audio Element
    const audio = new Audio();
    audio.src = URL.createObjectURL(file);
    audio.crossOrigin = "anonymous";
    audioRef.current = audio;

    // Create Nodes
    const source = audioContext.createMediaElementSource(audio);
    const low = audioContext.createBiquadFilter();
    const mid = audioContext.createBiquadFilter();
    const high = audioContext.createBiquadFilter();
    const gain = audioContext.createGain();
    const analyser = audioContext.createAnalyser();

    // Configure Nodes
    low.type = 'lowshelf';
    low.frequency.value = 320;
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 0.5;
    high.type = 'highshelf';
    high.frequency.value = 3200;

    gain.gain.value = volume * crossfaderGain;

    // Routing: Source -> Low -> Mid -> High -> Gain -> Analyser -> Master
    source.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(gain);
    gain.connect(analyser);
    analyser.connect(masterGainNode);

    // Store refs
    sourceNodeRef.current = source;
    filtersRef.current = { low, mid, high };
    gainNodeRef.current = gain;
    analyserRef.current = analyser;

    // Event Listeners
    audio.addEventListener('loadedmetadata', () => {
      setDuration(audio.duration);
    });
    audio.addEventListener('timeupdate', () => {
      setCurrentTime(audio.currentTime);
      onTimeUpdate(audio.currentTime, audio.duration);
    });
    audio.addEventListener('ended', () => {
      setIsPlaying(false);
      onTrackEnd();
    });

    return () => {
      audio.pause();
      audio.src = '';
      source.disconnect();
      low.disconnect();
      mid.disconnect();
      high.disconnect();
      gain.disconnect();
      analyser.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, audioContext, masterGainNode]);

  // Reactive Updates
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    if (gainNodeRef.current) {
      // Apply crossfader curve (simple linear for now, can be logarithmic)
      gainNodeRef.current.gain.setTargetAtTime(volume * crossfaderGain, audioContext?.currentTime || 0, 0.1);
    }
  }, [volume, crossfaderGain, audioContext]);

  useEffect(() => {
    if (filtersRef.current && audioContext) {
      filtersRef.current.low.gain.setTargetAtTime(eqLow, audioContext.currentTime, 0.1);
      filtersRef.current.mid.gain.setTargetAtTime(eqMid, audioContext.currentTime, 0.1);
      filtersRef.current.high.gain.setTargetAtTime(eqHigh, audioContext.currentTime, 0.1);
    }
  }, [eqLow, eqMid, eqHigh, audioContext]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setIsPlaying(false);
    }
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      if (audioContext?.state === 'suspended') {
        audioContext.resume();
      }
      audioRef.current.play();
      setIsPlaying(true);
    }
  };

  const handleCue = (idx: number) => {
    // Simple Hot Cue Logic: If not set, set it. If set, jump to it.
    // For this demo, we'll just have fixed jump points or 'restart'
    if (audioRef.current) {
        audioRef.current.currentTime = 0; // Cue usually means return to start or temp Cue
        if(!isPlaying) {
           // Preview
           audioRef.current.play().then(() => setTimeout(() => audioRef.current?.pause(), 300));
        }
    }
  };

  const formatTime = (time: number) => {
    const min = Math.floor(time / 60);
    const sec = Math.floor(time % 60);
    return `${min}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className={`flex flex-col h-full bg-panel rounded-xl overflow-hidden border border-zinc-700 shadow-2xl relative ${isPlaying ? `shadow-[${color}]` : ''}`}>
      {/* Visualizer Top */}
      <div className="h-32 bg-black relative border-b border-zinc-800">
        <Visualizer analyser={analyserRef.current} isPlaying={isPlaying} color={color} />
        <div className="absolute top-2 left-2 text-xs font-mono text-white/50 bg-black/50 px-2 py-1 rounded">
            {file ? `${file.name.substring(0, 30)}${file.name.length > 30 ? '...' : ''}` : 'NO TRACK LOADED'}
        </div>
        <div className="absolute top-2 right-2 font-mono text-xl font-bold tracking-widest text-white drop-shadow-md">
            {formatTime(currentTime)} <span className="text-xs text-zinc-500">/ {formatTime(duration)}</span>
        </div>
      </div>

      {/* Main Controls Area */}
      <div className="flex-1 flex flex-col p-4 gap-4">
        
        {/* Jog Wheel & Transport */}
        <div className="flex flex-row gap-4 items-center justify-between">
           {/* EQ Section */}
           <div className="flex flex-col gap-2 bg-zinc-900/50 p-2 rounded-lg border border-zinc-800">
             <ControlKnob label="HIGH" value={eqHigh} min={-20} max={20} onChange={setEqHigh} color={color} size={48} />
             <ControlKnob label="MID" value={eqMid} min={-20} max={20} onChange={setEqMid} color={color} size={48} />
             <ControlKnob label="LOW" value={eqLow} min={-20} max={20} onChange={setEqLow} color={color} size={48} />
           </div>

           {/* Jog / Platter */}
           <div className="relative group">
              <div 
                className={`w-40 h-40 rounded-full border-4 border-zinc-800 flex items-center justify-center bg-zinc-900 shadow-inner overflow-hidden ${isPlaying ? 'animate-spin-slow' : ''}`}
                style={{ borderColor: isPlaying ? color : '#27272a' }}
              >
                 <div className="w-36 h-36 rounded-full border border-zinc-700 bg-[conic-gradient(var(--tw-gradient-stops))] from-zinc-800 via-zinc-900 to-zinc-800 opacity-80"></div>
                 <div className="absolute w-full h-1 bg-white/20"></div>
                 <div className="absolute h-full w-1 bg-white/20"></div>
              </div>
           </div>

           {/* Pitch Slider */}
           <div className="h-48 w-12 bg-zinc-950 rounded-lg border border-zinc-800 relative flex justify-center py-2">
              <input 
                type="range" 
                min="0.5" 
                max="1.5" 
                step="0.01"
                value={playbackRate}
                onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
                className="absolute w-40 h-40 -rotate-90 origin-center top-4" // CSS rotation hack for vertical slider
              />
              <div 
                className="absolute bottom-2 text-[10px] font-mono font-bold text-center w-full pointer-events-none"
                style={{ color: playbackRate === 1 ? '#10b981' : color }}
              >
                {Math.round((playbackRate - 1) * 100)}%
              </div>
              <button 
                 onClick={() => setPlaybackRate(1)}
                 className="absolute -top-6 text-[10px] text-zinc-500 hover:text-white"
              >
                RESET
              </button>
           </div>
        </div>

        {/* Playback Controls */}
        <div className="grid grid-cols-4 gap-2 mt-auto">
           <button 
             onClick={() => handleCue(0)}
             className="col-span-1 bg-zinc-800 hover:bg-zinc-700 text-white font-bold py-4 rounded shadow-lg border-b-4 border-zinc-950 active:border-b-0 active:translate-y-1 transition-all flex flex-col items-center justify-center gap-1"
           >
             <div className="w-2 h-2 rounded-full bg-orange-500"></div>
             CUE
           </button>
           
           <button 
             onClick={togglePlay}
             className={`col-span-2 ${isPlaying ? 'bg-green-500 hover:bg-green-400 border-green-700' : 'bg-zinc-700 hover:bg-zinc-600 border-zinc-900'} text-white font-bold py-4 rounded shadow-lg border-b-4 active:border-b-0 active:translate-y-1 transition-all flex items-center justify-center`}
           >
             {isPlaying ? <Pause fill="white" /> : <Play fill="white" />}
           </button>

           <div className="col-span-1 flex flex-col gap-1">
             <label className="flex-1 bg-zinc-800 hover:bg-zinc-700 rounded cursor-pointer flex items-center justify-center">
               <Upload size={16} className="text-zinc-400" />
               <input type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
             </label>
             <button onClick={() => setPlaybackRate(1)} className="flex-1 bg-zinc-800 hover:bg-zinc-700 rounded flex items-center justify-center">
               <RotateCcw size={16} className="text-zinc-400" />
             </button>
           </div>
        </div>
      </div>
    </div>
  );
});

Deck.displayName = 'Deck';

export default Deck;
