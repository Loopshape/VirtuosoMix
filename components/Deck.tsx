import React, { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { Play, Pause, Square, Upload, FastForward, Rewind, Plus, Minus, RotateCcw, Loader, Disc, ListPlus } from 'lucide-react';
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
  onSync: () => void; // Changed: No longer passes targetBPM, App.tsx handles comparison
  onTrackLoaded: (file: File, bpm: number | null, duration: number, title: string) => void;
  onAddToPlaylist: (file: File, bpm: number | null, duration: number, title: string) => void;
  initialFile?: File | null; // For loading from playlist
}

export interface DeckHandle {
  play: () => void;
  pause: () => void;
  fadeIn: (duration: number) => void;
  fadeOut: (duration: number) => void;
  isPlaying: boolean;
  getDuration: () => number;
  getCurrentTime: () => number;
  getBpm: () => number | null;
  setPlaybackRate: (rate: number) => void;
  getPlaybackRate: () => number;
  setFileAndPlay: (file: File) => void; // New for loading from playlist
  getCurrentFile: () => File | null; // Expose current file
}

const Deck = forwardRef<DeckHandle, DeckProps>(({ 
  id, 
  audioContext, 
  masterGainNode, 
  crossfaderGain, 
  onTrackEnd, 
  onTimeUpdate,
  color,
  onSync, // Changed
  onTrackLoaded,
  onAddToPlaylist,
  initialFile
}, ref) => {
  // State
  const [file, setFile] = useState<File | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1); // Internal channel fader
  const [bpm, setBpm] = useState<number | null>(null);
  const [isBpmDetecting, setIsBpmDetecting] = useState(false);
  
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
  // const audioBufferRef = useRef<AudioBuffer | null>(null); // Not strictly needed as decodedBuffer is used directly

  // UseImperativeHandle for Automix control and Sync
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
    getBpm: () => bpm,
    setPlaybackRate: (rate: number) => setPlaybackRate(rate),
    getPlaybackRate: () => playbackRate,
    setFileAndPlay: (newFile: File) => {
      setFile(newFile);
      // Reset state for new file
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBpm(null);
      // Actual playback will start once useEffect re-initializes audio
    },
    getCurrentFile: () => file,
  }));

  // BPM Detection Function (simplified autocorrelation)
  const detectBPM = async (audioBuffer: AudioBuffer): Promise<number | null> => {
    if (!audioContext) return null;
    setIsBpmDetecting(true);
    setBpm(null);

    try {
      const offlineContext = new OfflineAudioContext(
        audioBuffer.numberOfChannels,
        audioBuffer.length,
        audioBuffer.sampleRate
      );
      const source = offlineContext.createBufferSource();
      source.buffer = audioBuffer;

      // Filter to isolate bass frequencies (where beats are prominent)
      const filter = offlineContext.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 150; // Cutoff for bass
      filter.Q.value = 1;

      source.connect(filter);
      filter.connect(offlineContext.destination);
      source.start(0);

      const renderedBuffer = await offlineContext.startRendering();
      const data = renderedBuffer.getChannelData(0);
      const sampleRate = renderedBuffer.sampleRate;

      const max_frequency = 200; // Max BPM to check (e.g., 200 BPM = 3.33 Hz)
      const min_frequency = 60; // Min BPM to check (e.g., 60 BPM = 1 Hz)

      // Simple autocorrelation for peak detection
      const correlations: number[] = [];
      const maxLag = Math.floor(sampleRate / min_frequency * 2); // Max lag to check for 60 BPM (2 beats)
      const minLag = Math.floor(sampleRate / max_frequency * 0.5); // Min lag to check for 200 BPM (half beat)

      for (let lag = minLag; lag < maxLag; lag++) {
        let correlation = 0;
        for (let i = 0; i < data.length - lag; i++) {
          correlation += data[i] * data[i + lag];
        }
        correlations.push(correlation);
      }

      let maxCorrelation = 0;
      let bestLag = 0;
      for (let i = 0; i < correlations.length; i++) {
        if (correlations[i] > maxCorrelation) {
          maxCorrelation = correlations[i];
          bestLag = i + minLag;
        }
      }

      if (bestLag > 0) {
        const bpm = 60 * sampleRate / bestLag;
        return Math.round(bpm * 10) / 10; // Round to 1 decimal place
      } else {
        return null;
      }
    } catch (e) {
      console.error("BPM detection failed:", e);
      return null;
    } finally {
      setIsBpmDetecting(false);
    }
  };

  // Effect to handle initial file loading or external file changes
  useEffect(() => {
    if (initialFile && initialFile !== file) {
      setFile(initialFile);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBpm(null);
    }
  }, [initialFile, file]);

  // Initialize Audio Logic when File Loaded
  useEffect(() => {
    if (!file || !audioContext || !masterGainNode) return;

    const loadAudioAndDetectBPM = async () => {
      // Clean up previous audio resources
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (sourceNodeRef.current) sourceNodeRef.current.disconnect();
      if (filtersRef.current) {
        filtersRef.current.low.disconnect();
        filtersRef.current.mid.disconnect();
        filtersRef.current.high.disconnect();
      }
      if (gainNodeRef.current) gainNodeRef.current.disconnect();
      if (analyserRef.current) analyserRef.current.disconnect();


      // Create Audio Element
      const audio = new Audio();
      audio.crossOrigin = "anonymous";
      audioRef.current = audio;

      // Read file as ArrayBuffer for BPM detection
      const arrayBuffer = await file.arrayBuffer();
      const decodedBuffer = await audioContext.decodeAudioData(arrayBuffer);
      // audioBufferRef.current = decodedBuffer; // No longer storing this ref

      // Set audio src using object URL for HTMLAudioElement playback
      audio.src = URL.createObjectURL(new Blob([arrayBuffer], { type: file.type }));

      const detectedBpm = await detectBPM(decodedBuffer);
      setBpm(detectedBpm);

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
        // Call onTrackLoaded only when all metadata is available
        onTrackLoaded(file, detectedBpm, audio.duration, file.name.replace(/\.[^/.]+$/, ""));
      });
      audio.addEventListener('timeupdate', () => {
        setCurrentTime(audio.currentTime);
        onTimeUpdate(audio.currentTime, audio.duration);
      });
      audio.addEventListener('ended', () => {
        setIsPlaying(false);
        onTrackEnd();
      });
    };

    loadAudioAndDetectBPM().catch(console.error);

    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (sourceNodeRef.current) sourceNodeRef.current.disconnect();
      if (filtersRef.current) {
        filtersRef.current.low.disconnect();
        filtersRef.current.mid.disconnect();
        filtersRef.current.high.disconnect();
      }
      if (gainNodeRef.current) gainNodeRef.current.disconnect();
      if (analyserRef.current) analyserRef.current.disconnect();
      setBpm(null); // Clear BPM on unmount/new file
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
    if (gainNodeRef.current && audioContext) {
      // Apply crossfader curve (simple linear for now, can be logarithmic)
      gainNodeRef.current.gain.setTargetAtTime(volume * crossfaderGain, audioContext.currentTime, 0.1);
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
      setCurrentTime(0);
      setDuration(0);
      setBpm(null);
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

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !duration || duration === 0) return;

    const progressBar = e.currentTarget;
    const clickX = e.clientX - progressBar.getBoundingClientRect().left;
    const newTime = (clickX / progressBar.offsetWidth) * duration;
    audioRef.current.currentTime = newTime;
  };

  const handleAddTrackToPlaylist = () => {
    if (file && bpm !== null && duration > 0) {
      onAddToPlaylist(file, bpm, duration, file.name.replace(/\.[^/.]+$/, ""));
    } else {
      console.warn("Cannot add to playlist: track not fully loaded or BPM not detected.");
    }
  };

  return (
    <div className={`flex flex-col h-full bg-panel rounded-xl overflow-hidden border border-zinc-700 shadow-2xl relative ${isPlaying ? `shadow-[${color}]` : ''}`}>
      {/* Visualizer Top */}
      <div className="h-32 bg-black relative border-b border-zinc-800">
        <Visualizer analyser={analyserRef.current} isPlaying={isPlaying} color={color} />
        <div className="absolute top-2 left-2 text-xs font-mono text-white/50 bg-black/50 px-2 py-1 rounded-br-lg">
            {file ? `${file.name.replace(/\.[^/.]+$/, "").substring(0, 30)}${file.name.length > 30 ? '...' : ''}` : 'NO TRACK LOADED'}
        </div>
        
        {/* BPM Display */}
        <div className="absolute top-2 right-2 flex items-center gap-2 bg-black/50 px-2 py-1 rounded-bl-lg">
          {isBpmDetecting ? (
            <Loader size={12} className="text-zinc-400 animate-spin" />
          ) : (
            <Disc size={12} className="text-zinc-400" />
          )}
          <span className="font-mono text-sm font-bold tracking-widest" style={{ color: color }}>
            {isBpmDetecting ? 'DETECTING...' : (bpm ? `${bpm} BPM` : 'N/A BPM')}
          </span>
        </div>

        {/* Time Display and Seek Bar */}
        <div className="absolute bottom-0 left-0 right-0 p-2">
          <div 
            className="w-full h-2 bg-zinc-800 rounded-full cursor-pointer relative overflow-hidden group"
            onClick={handleSeek}
            aria-label="Seek track position"
            role="progressbar"
            aria-valuenow={currentTime}
            aria-valuemin={0}
            aria-valuemax={duration}
          >
            <div 
              className="h-full rounded-full transition-all duration-75 ease-out" 
              style={{ 
                width: `${(currentTime / duration) * 100 || 0}%`,
                backgroundColor: color,
                boxShadow: `0 0 8px 0px ${color}`
              }}
            ></div>
            <div 
              className="absolute top-0 h-full rounded-full cursor-grab opacity-0 group-hover:opacity-100 transition-opacity" 
              style={{ 
                left: `calc(${(currentTime / duration) * 100 || 0}% - 8px)`, 
                width: '16px', 
                backgroundColor: color,
              }}
            ></div>
          </div>
          <div className="flex justify-between text-[10px] font-mono font-bold text-zinc-400 mt-1">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      </div>

      {/* Main Controls Area */}
      <div className="flex-1 flex flex-col p-4 gap-4">
        
        {/* Jog Wheel & Transport */}
        <div className="flex flex-row gap-4 items-center justify-between">
           {/* EQ Section */}
           <div className="flex flex-col gap-2 bg-zinc-900/50 p-2 rounded-lg border border-zinc-800">
             <ControlKnob label="HIGH" value={eqHigh} min={-20} max={20} onChange={setEqHigh} color={color} size={48} defaultValue={0} />
             <ControlKnob label="MID" value={eqMid} min={-20} max={20} onChange={setEqMid} color={color} size={48} defaultValue={0} />
             <ControlKnob label="LOW" value={eqLow} min={-20} max={20} onChange={setEqLow} color={color} size={48} defaultValue={0} />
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
                className="absolute w-40 h-40 -rotate-90 origin-center top-4 slider-thumb-hidden" // CSS rotation hack for vertical slider
              />
              {/* Custom Thumb */}
              <div 
                className="absolute w-8 h-8 bg-zinc-300 rounded shadow-lg border border-zinc-400 z-10 pointer-events-none transition-all duration-75 ease-out"
                style={{ 
                  top: `calc(${((1.5 - playbackRate) / 1.0) * 100}% - 16px)`, // 1.0 is range (1.5-0.5)
                  left: '50%',
                  transform: 'translateX(-50%)'
                }}
              >
                <div className="w-0.5 h-4 bg-zinc-400 mx-auto mt-2"></div>
              </div>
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
             <button 
                onClick={handleAddTrackToPlaylist}
                className="flex-1 bg-zinc-800 hover:bg-zinc-700 rounded flex items-center justify-center"
                disabled={!file || isBpmDetecting || bpm === null || duration === 0}
                title={!file ? "Load track first" : (isBpmDetecting ? "Detecting BPM..." : "Add current track to playlist")}
             >
               <ListPlus size={16} className={`transition-colors ${file && !isBpmDetecting && bpm !== null ? 'text-blue-400' : 'text-zinc-400'}`} />
               <span className="ml-1 text-[10px] font-bold text-zinc-400">ADD</span>
             </button>
           </div>
           <button 
              onClick={() => onSync()} // Changed: No longer passes BPM, App.tsx handles comparison
              className="col-span-4 bg-zinc-800 hover:bg-zinc-700 text-white font-bold py-2 rounded shadow-lg border-b-4 border-zinc-950 active:border-b-0 active:translate-y-1 transition-all flex items-center justify-center mt-2"
              disabled={isBpmDetecting || bpm === null || !file}
              title={bpm === null ? "Load track & detect BPM first" : "Sync with other deck"}
           >
             <RotateCcw size={16} className={`transition-colors ${bpm !== null ? 'text-green-400' : 'text-zinc-400'}`} />
             <span className="ml-2 text-xs font-bold text-zinc-400">SYNC</span>
           </button>
        </div>
      </div>
    </div>
  );
});

Deck.displayName = 'Deck';

export default Deck;