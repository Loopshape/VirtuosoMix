import React, { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { Play, Pause, Upload, RotateCcw, Loader, Disc, ListPlus, FastForward, Rewind, X, Repeat, Grid3X3 } from 'lucide-react';
import ControlKnob from './ControlKnob';
import Visualizer from './Visualizer';
import Waveform from './Waveform';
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
  onSync: () => void;
  onTrackLoaded: (file: File, bpm: number | null, duration: number, title: string) => void;
  onAddToPlaylist: (file: File, bpm: number | null, duration: number, title: string) => void;
  initialFile?: File | null;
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
  setFileAndPlay: (file: File) => void;
  getCurrentFile: () => File | null;
}

const Deck = forwardRef<DeckHandle, DeckProps>(({ 
  id, 
  audioContext, 
  masterGainNode, 
  crossfaderGain, 
  onTrackEnd, 
  onTimeUpdate,
  color,
  onSync,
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
  const [playbackRateOffset, setPlaybackRateOffset] = useState(0); // For pitch bend
  const [volume, setVolume] = useState(1); 
  const [bpm, setBpm] = useState<number | null>(null);
  const [isBpmDetecting, setIsBpmDetecting] = useState(false);
  const [syncFlash, setSyncFlash] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  
  // EQ State
  const [eqHigh, setEqHigh] = useState(0);
  const [eqMid, setEqMid] = useState(0);
  const [eqLow, setEqLow] = useState(0);

  // Hot Cues
  const [hotCues, setHotCues] = useState<(number | null)[]>([null, null, null, null]);

  // Loops
  const [loopActive, setLoopActive] = useState(false);
  const [loopIn, setLoopIn] = useState<number | null>(null);
  const [loopOut, setLoopOut] = useState<number | null>(null);
  const [activeLoopSize, setActiveLoopSize] = useState<number | null>(null);

  // Audio Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const filtersRef = useRef<{ low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode } | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);

  // UseImperativeHandle
  useImperativeHandle(ref, () => ({
    play: () => {
      if (audioRef.current && audioRef.current.src) {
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
    fadeIn: (dur) => {},
    fadeOut: (dur) => {},
    isPlaying,
    getDuration: () => duration,
    getCurrentTime: () => currentTime,
    getBpm: () => bpm,
    setPlaybackRate: (rate: number) => setPlaybackRate(rate),
    getPlaybackRate: () => playbackRate,
    setFileAndPlay: (newFile: File) => {
      setFile(newFile);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBpm(null);
      setHotCues([null, null, null, null]);
      setLoopActive(false);
      setLoopIn(null);
      setLoopOut(null);
    },
    getCurrentFile: () => file,
  }));

  // BPM Detection Function
  const detectBPM = async (buffer: AudioBuffer): Promise<number | null> => {
    if (!audioContext) return null;
    setIsBpmDetecting(true);
    setBpm(null);

    try {
      const offlineContext = new OfflineAudioContext(
        buffer.numberOfChannels,
        buffer.length,
        buffer.sampleRate
      );
      const source = offlineContext.createBufferSource();
      source.buffer = buffer;

      const filter = offlineContext.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 150; 
      filter.Q.value = 1;

      source.connect(filter);
      filter.connect(offlineContext.destination);
      source.start(0);

      const renderedBuffer = await offlineContext.startRendering();
      const data = renderedBuffer.getChannelData(0);
      const sampleRate = renderedBuffer.sampleRate;

      const max_frequency = 200; 
      const min_frequency = 60; 

      const correlations: number[] = [];
      const maxLag = Math.floor(sampleRate / min_frequency * 2); 
      const minLag = Math.floor(sampleRate / max_frequency * 0.5); 

      for (let lag = minLag; lag < maxLag; lag++) {
        let correlation = 0;
        // Optimization: Step larger to save CPU
        for (let i = 0; i < data.length - lag; i += 4) {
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
        return Math.round(bpm * 10) / 10; 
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

  useEffect(() => {
    if (initialFile && initialFile !== file) {
      setFile(initialFile);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBpm(null);
      setHotCues([null, null, null, null]);
      setLoopActive(false);
      setLoopIn(null);
      setLoopOut(null);
    }
  }, [initialFile, file]);

  // Loop Check Logic - High frequency check
  useEffect(() => {
    if (!loopActive || loopIn === null || loopOut === null || !isPlaying) return;

    let animationFrameId: number;

    const checkLoop = () => {
      if (audioRef.current) {
        // If we passed the loop out point, seek back to loop in
        if (audioRef.current.currentTime >= loopOut) {
           audioRef.current.currentTime = loopIn;
        }
      }
      animationFrameId = requestAnimationFrame(checkLoop);
    };

    animationFrameId = requestAnimationFrame(checkLoop);

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [loopActive, loopIn, loopOut, isPlaying]);


  // Audio Init
  useEffect(() => {
    if (!file || !audioContext || !masterGainNode) return;
    
    let objectUrl: string | null = null;
    let isCancelled = false;

    const loadAudioAndDetectBPM = async () => {
      // Clean up previous if any (though useEffect cleanup handles this mostly)
      if (audioRef.current) {
        audioRef.current.pause();
      }

      const audio = new Audio();
      audio.crossOrigin = "anonymous";
      
      try {
        const arrayBuffer = await file.arrayBuffer();
        if (isCancelled) return;

        const decodedBuffer = await audioContext.decodeAudioData(arrayBuffer);
        if (isCancelled) return;
        
        setAudioBuffer(decodedBuffer); // Store for waveform
        
        // Detect BPM
        const detectedBpm = await detectBPM(decodedBuffer);
        if (isCancelled) return;
        setBpm(detectedBpm);

        objectUrl = URL.createObjectURL(new Blob([arrayBuffer], { type: file.type }));
        audio.src = objectUrl;

        const source = audioContext.createMediaElementSource(audio);
        const low = audioContext.createBiquadFilter();
        const mid = audioContext.createBiquadFilter();
        const high = audioContext.createBiquadFilter();
        const gain = audioContext.createGain();
        const analyser = audioContext.createAnalyser();

        low.type = 'lowshelf';
        low.frequency.value = 320;
        mid.type = 'peaking';
        mid.frequency.value = 1000;
        mid.Q.value = 0.5;
        high.type = 'highshelf';
        high.frequency.value = 3200;

        gain.gain.value = volume * crossfaderGain;

        source.connect(low);
        low.connect(mid);
        mid.connect(high);
        high.connect(gain);
        gain.connect(analyser);
        analyser.connect(masterGainNode);

        // Assign refs now that setup is complete
        audioRef.current = audio;
        sourceNodeRef.current = source;
        filtersRef.current = { low, mid, high };
        gainNodeRef.current = gain;
        analyserRef.current = analyser;

        audio.addEventListener('loadedmetadata', () => {
          if (isCancelled) return;
          setDuration(audio.duration);
          onTrackLoaded(file, detectedBpm, audio.duration, file.name.replace(/\.[^/.]+$/, ""));
        });
        audio.addEventListener('timeupdate', () => {
           if (isCancelled) return;
          setCurrentTime(audio.currentTime);
          onTimeUpdate(audio.currentTime, audio.duration);
        });
        audio.addEventListener('ended', () => {
           if (isCancelled) return;
          setIsPlaying(false);
          onTrackEnd();
        });
      } catch (err) {
        console.error("Error loading audio:", err);
      }
    };

    loadAudioAndDetectBPM().catch(console.error);

    return () => {
      isCancelled = true;
      if (audioRef.current) {
        audioRef.current.pause();
        // Do NOT set src = '' to avoid "The element has no supported sources" error.
        // Just let it be garbage collected.
      }
      if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
      }
      
      if (sourceNodeRef.current) {
        try { sourceNodeRef.current.disconnect(); } catch(e) {}
      }
      if (filtersRef.current) {
        try {
            filtersRef.current.low.disconnect();
            filtersRef.current.mid.disconnect();
            filtersRef.current.high.disconnect();
        } catch(e) {}
      }
      if (gainNodeRef.current) {
        try { gainNodeRef.current.disconnect(); } catch(e) {}
      }
      if (analyserRef.current) {
        try { analyserRef.current.disconnect(); } catch(e) {}
      }
      setBpm(null); 
    };
  }, [file, audioContext, masterGainNode]);

  // Combined Playback Rate (Slider + Bend)
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = Math.max(0.1, playbackRate + playbackRateOffset);
    }
  }, [playbackRate, playbackRateOffset]);

  useEffect(() => {
    if (gainNodeRef.current && audioContext) {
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
      setHotCues([null, null, null, null]);
    }
  };

  const togglePlay = () => {
    if (!audioRef.current || !audioRef.current.src) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      if (audioContext?.state === 'suspended') {
        audioContext.resume();
      }
      audioRef.current.play().catch(e => console.error("Play failed:", e));
      setIsPlaying(true);
    }
  };

  const handleCue = (idx: number) => {
    if (audioRef.current && audioRef.current.src) {
        audioRef.current.currentTime = 0; 
        if(!isPlaying) {
           audioRef.current.play().then(() => setTimeout(() => audioRef.current?.pause(), 300)).catch(console.error);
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
    }
  };

  // Hot Cues Logic
  const handleHotCueClick = (index: number) => {
    if (!audioRef.current || !audioRef.current.src) return;
    
    if (hotCues[index] !== null) {
      // Jump to cue
      audioRef.current.currentTime = hotCues[index]!;
      // Optional: Play on jump?
      if (!isPlaying) {
         audioRef.current.play().catch(console.error);
         setIsPlaying(true);
      }
    } else {
      // Set cue
      const newCues = [...hotCues];
      newCues[index] = audioRef.current.currentTime;
      setHotCues(newCues);
    }
  };

  const handleClearCue = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    const newCues = [...hotCues];
    newCues[index] = null;
    setHotCues(newCues);
  };

  // Callback from Waveform
  const handleCueUpdate = (index: number, time: number) => {
    const newCues = [...hotCues];
    newCues[index] = time;
    setHotCues(newCues);
  };

  // Loop Logic
  const toggleLoop = (beats: number) => {
    if (!bpm || !audioRef.current) return;
    
    // If clicking same active loop button, toggle off
    if (loopActive && activeLoopSize === beats) {
        setLoopActive(false);
        setLoopIn(null);
        setLoopOut(null);
        setActiveLoopSize(null);
        return;
    }

    const secondsPerBeat = 60 / bpm;
    const loopDuration = secondsPerBeat * beats;
    const start = audioRef.current.currentTime;
    
    // Ideally snap to grid, but for now just use current time
    setLoopIn(start);
    setLoopOut(start + loopDuration);
    setLoopActive(true);
    setActiveLoopSize(beats);
  };

  const exitLoop = () => {
    setLoopActive(false);
    setLoopIn(null);
    setLoopOut(null);
    setActiveLoopSize(null);
  };

  // Callback from Waveform
  const handleLoopUpdate = (inPoint: number | null, outPoint: number | null) => {
     setLoopIn(inPoint);
     setLoopOut(outPoint);
     if (inPoint !== null && outPoint !== null) {
         setLoopActive(true);
         setActiveLoopSize(null); // Custom size
     } else {
         setLoopActive(false);
     }
  };

  const clearAllPerformance = () => {
    setHotCues([null, null, null, null]);
    exitLoop();
  };

  // Pitch Bend Logic
  const startPitchBend = (direction: 'up' | 'down') => {
    setPlaybackRateOffset(direction === 'up' ? 0.04 : -0.04); // 4% bend
  };
  const stopPitchBend = () => {
    setPlaybackRateOffset(0);
  };

  const triggerSync = () => {
      onSync();
      setSyncFlash(true);
      setTimeout(() => setSyncFlash(false), 500);
  };

  const formatDb = (val: number) => `${val > 0 ? '+' : ''}${Math.round(val)} dB`;

  return (
    <div className={`flex flex-col h-full bg-panel rounded-xl overflow-hidden border border-zinc-700 shadow-2xl relative ${isPlaying ? `shadow-[${color}]` : ''}`}>
      {/* Visualizer & Waveform */}
      <div className="bg-black relative border-b border-zinc-800 flex flex-col">
        {/* Spectral Viz */}
        <div className="h-24 relative">
             <Visualizer analyser={analyserRef.current} isPlaying={isPlaying} color={color} />
             <div className="absolute top-2 left-2 text-xs font-mono text-white/50 bg-black/50 px-2 py-1 rounded-br-lg">
                {file ? `${file.name.replace(/\.[^/.]+$/, "").substring(0, 30)}${file.name.length > 30 ? '...' : ''}` : 'NO TRACK LOADED'}
            </div>
             <div className={`absolute top-2 right-2 flex items-center gap-2 bg-black/50 px-2 py-1 rounded-bl-lg transition-all duration-150 ${syncFlash ? 'bg-white text-black' : ''}`}>
                {isBpmDetecting ? (
                    <Loader size={12} className="text-zinc-400 animate-spin" />
                ) : (
                    <Disc size={12} className={`${syncFlash ? 'text-black' : 'text-zinc-400'}`} />
                )}
                <span className={`font-mono text-sm font-bold tracking-widest ${syncFlash ? 'text-black' : ''}`} style={{ color: syncFlash ? 'black' : color }}>
                    {isBpmDetecting ? 'DETECTING...' : (bpm ? `${bpm} BPM` : 'N/A BPM')}
                </span>
             </div>
        </div>

        {/* Waveform */}
        <div className="h-20 border-t border-zinc-900">
           <Waveform 
              buffer={audioBuffer} 
              currentTime={currentTime} 
              duration={duration} 
              color={color} 
              hotCues={hotCues} 
              loopIn={loopIn}
              loopOut={loopOut}
              bpm={bpm}
              showGrid={showGrid}
              onLoopChange={handleLoopUpdate}
              onCueChange={handleCueUpdate}
           />
        </div>

        {/* Seek Bar (Legacy bar below waveform - kept for quick jump across whole track) */}
        <div className="flex justify-between text-[10px] font-mono font-bold text-zinc-400 px-2 py-1 bg-zinc-950">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
        </div>
      </div>

      {/* Main Controls Area */}
      <div className="flex-1 flex flex-col p-4 gap-4">
        
        {/* Middle Section: EQ, Platter, Pitch */}
        <div className="flex flex-row gap-4 items-center justify-between">
           {/* EQ Section with dB display */}
           <div className="flex flex-col gap-2 bg-zinc-900/50 p-2 rounded-lg border border-zinc-800">
             <ControlKnob label="HIGH" value={eqHigh} min={-26} max={6} onChange={setEqHigh} color={color} size={48} defaultValue={0} formatValue={formatDb} />
             <ControlKnob label="MID" value={eqMid} min={-26} max={6} onChange={setEqMid} color={color} size={48} defaultValue={0} formatValue={formatDb} />
             <ControlKnob label="LOW" value={eqLow} min={-26} max={6} onChange={setEqLow} color={color} size={48} defaultValue={0} formatValue={formatDb} />
           </div>

           {/* Jog / Platter */}
           <div className="relative group">
              <div 
                className={`w-36 h-36 rounded-full border-4 border-zinc-800 flex items-center justify-center bg-zinc-900 shadow-inner overflow-hidden transition-all duration-100 ${isPlaying ? 'animate-spin-slow' : ''}`}
                style={{ 
                    borderColor: playbackRateOffset !== 0 ? (playbackRateOffset > 0 ? '#10b981' : '#f59e0b') : (isPlaying ? color : '#27272a'),
                    boxShadow: playbackRateOffset !== 0 ? `0 0 20px ${playbackRateOffset > 0 ? 'rgba(16, 185, 129, 0.4)' : 'rgba(245, 158, 11, 0.4)'}` : 'none'
                }}
              >
                 <div className="w-32 h-32 rounded-full border border-zinc-700 bg-[conic-gradient(var(--tw-gradient-stops))] from-zinc-800 via-zinc-900 to-zinc-800 opacity-80"></div>
                 <div className="absolute w-full h-1 bg-white/20"></div>
                 <div className="absolute h-full w-1 bg-white/20"></div>
              </div>
              {playbackRateOffset !== 0 && (
                <div className="absolute inset-0 flex items-center justify-center">
                    <span className="font-bold text-xl text-white drop-shadow-md">
                        {playbackRateOffset > 0 ? '+' : '-'}
                    </span>
                </div>
              )}
           </div>

           {/* Pitch Slider with Bend Buttons */}
           <div className="flex flex-col items-center gap-2">
               <div className="h-40 w-10 bg-zinc-950 rounded-lg border border-zinc-800 relative flex justify-center py-2">
                  <input 
                    type="range" 
                    min="0.92" 
                    max="1.08" 
                    step="0.001"
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
                    className="absolute w-36 h-36 -rotate-90 origin-center top-2 slider-thumb-hidden" 
                  />
                  <div 
                    className="absolute w-8 h-6 bg-zinc-300 rounded shadow-lg border border-zinc-400 z-10 pointer-events-none transition-all duration-75 ease-out flex items-center justify-center"
                    style={{ 
                      top: `calc(${((1.08 - playbackRate) / 0.16) * 100}% - 12px)`,
                      left: '50%',
                      transform: 'translateX(-50%)'
                    }}
                  >
                    <div className="w-4 h-0.5 bg-zinc-500"></div>
                  </div>
                  {/* Zero Mark */}
                  <div className="absolute top-1/2 w-full h-0.5 bg-zinc-700 -z-0"></div>
                  
                  <button 
                     onClick={() => setPlaybackRate(1)}
                     className="absolute -top-5 text-[9px] text-zinc-500 hover:text-white uppercase"
                  >
                    Reset
                  </button>
               </div>
               
               <div className="flex flex-col gap-1 w-full">
                   <button 
                     onMouseDown={() => startPitchBend('down')} 
                     onMouseUp={stopPitchBend}
                     onMouseLeave={stopPitchBend}
                     className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px] font-bold py-1 rounded border-b-2 border-zinc-900 active:border-b-0 active:translate-y-[2px]"
                   >
                     -
                   </button>
                   <button 
                     onMouseDown={() => startPitchBend('up')} 
                     onMouseUp={stopPitchBend}
                     onMouseLeave={stopPitchBend}
                     className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[10px] font-bold py-1 rounded border-b-2 border-zinc-900 active:border-b-0 active:translate-y-[2px]"
                   >
                     +
                   </button>
               </div>
               <div className="text-[10px] font-mono text-zinc-500">{Math.round((playbackRate - 1) * 100)}%</div>
           </div>
        </div>

        {/* Performance Pad Header */}
        <div className="flex items-center justify-between px-1 -mb-2 mt-1">
            <span className="text-[10px] font-bold text-zinc-600 tracking-wider">PADS</span>
            <button 
                onClick={clearAllPerformance}
                className="text-[9px] font-bold text-zinc-600 hover:text-red-400 transition-colors uppercase"
            >
                Clear All
            </button>
        </div>

        {/* Performance Pad (Cues & Loops) */}
        <div className="flex gap-2 h-10">
            {/* Hot Cues 1-4 */}
            <div className="flex-1 grid grid-cols-4 gap-1">
                {hotCues.map((cue, idx) => (
                    <button
                        key={idx}
                        onClick={() => handleHotCueClick(idx)}
                        className={`relative rounded border-b-2 active:border-b-0 active:translate-y-[1px] transition-all flex items-center justify-center text-[10px] font-bold ${cue !== null ? 'bg-cyan-900/50 border-cyan-800 text-cyan-200 shadow-[0_0_10px_rgba(6,182,212,0.2)]' : 'bg-zinc-800 border-zinc-900 text-zinc-500 hover:bg-zinc-750'}`}
                    >
                        {idx + 1}
                        {cue !== null && (
                            <div 
                            onClick={(e) => handleClearCue(e, idx)}
                            className="absolute top-0.5 right-0.5 w-2 h-2 bg-black/50 rounded-full flex items-center justify-center hover:bg-red-500/80 cursor-pointer"
                            >
                                <X size={6} />
                            </div>
                        )}
                    </button>
                ))}
            </div>
            
            {/* Loops */}
            <div className="flex-1 flex gap-1">
                <button 
                    onClick={() => toggleLoop(4)}
                    className={`flex-1 rounded border-b-2 active:border-b-0 active:translate-y-[1px] transition-all flex items-center justify-center text-[10px] font-bold ${activeLoopSize === 4 ? 'bg-indigo-600 border-indigo-800 text-white' : 'bg-zinc-800 border-zinc-900 text-zinc-500 hover:bg-zinc-750'}`}
                >
                    4
                </button>
                <button 
                    onClick={() => toggleLoop(8)}
                    className={`flex-1 rounded border-b-2 active:border-b-0 active:translate-y-[1px] transition-all flex items-center justify-center text-[10px] font-bold ${activeLoopSize === 8 ? 'bg-indigo-600 border-indigo-800 text-white' : 'bg-zinc-800 border-zinc-900 text-zinc-500 hover:bg-zinc-750'}`}
                >
                    8
                </button>
                <button 
                    onClick={() => toggleLoop(16)}
                    className={`flex-1 rounded border-b-2 active:border-b-0 active:translate-y-[1px] transition-all flex items-center justify-center text-[10px] font-bold ${activeLoopSize === 16 ? 'bg-indigo-600 border-indigo-800 text-white' : 'bg-zinc-800 border-zinc-900 text-zinc-500 hover:bg-zinc-750'}`}
                >
                    16
                </button>
                <button 
                    onClick={exitLoop}
                    className={`flex-1 rounded border-b-2 active:border-b-0 active:translate-y-[1px] transition-all flex items-center justify-center text-[10px] font-bold ${loopActive ? 'bg-red-900/50 border-red-800 text-red-200 animate-pulse' : 'bg-zinc-800 border-zinc-900 text-zinc-500'}`}
                >
                    EXIT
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
             >
               <ListPlus size={16} className={`transition-colors ${file && !isBpmDetecting && bpm !== null ? 'text-blue-400' : 'text-zinc-400'}`} />
               <span className="ml-1 text-[10px] font-bold text-zinc-400">ADD</span>
             </button>
           </div>
           
           <div className="col-span-4 flex gap-2 mt-2">
             <button 
                onClick={triggerSync}
                className="flex-[2] bg-zinc-800 hover:bg-zinc-700 text-white font-bold py-2 rounded shadow-lg border-b-4 border-zinc-950 active:border-b-0 active:translate-y-1 transition-all flex items-center justify-center"
                disabled={isBpmDetecting || bpm === null || !file}
             >
               <RotateCcw size={16} className={`transition-colors ${bpm !== null ? 'text-green-400' : 'text-zinc-400'}`} />
               <span className="ml-2 text-xs font-bold text-zinc-400">SYNC</span>
             </button>
             <button 
                onClick={() => setShowGrid(!showGrid)}
                className={`flex-1 bg-zinc-800 hover:bg-zinc-700 text-white font-bold py-2 rounded shadow-lg border-b-4 border-zinc-950 active:border-b-0 active:translate-y-1 transition-all flex items-center justify-center ${showGrid ? 'text-indigo-400' : 'text-zinc-400'}`}
                title="Toggle Beat Grid"
                disabled={bpm === null}
             >
               <Grid3X3 size={16} />
             </button>
           </div>
        </div>
      </div>
    </div>
  );
});

Deck.displayName = 'Deck';

export default Deck;