import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic2, Zap, LayoutDashboard, Settings, Volume2, Disc, Play } from 'lucide-react';
import Deck, { DeckHandle } from './components/Deck';
import { AudioEngine, PlaylistItem, DeckId } from './types';

const App: React.FC = () => {
  const [engine, setEngine] = useState<AudioEngine | null>(null);
  const [crossfader, setCrossfader] = useState(0); // -1 (A) to 1 (B)
  const [masterVolume, setMasterVolume] = useState(0.8);
  const [automixEnabled, setAutomixEnabled] = useState(false);
  const [activeDeck, setActiveDeck] = useState<'A' | 'B'>('A');
  const [isStarted, setIsStarted] = useState(false);
  const [playlist, setPlaylist] = useState<PlaylistItem[]>([]);
  const [currentPlaylistIndexA, setCurrentPlaylistIndexA] = useState<number | null>(null);
  const [currentPlaylistIndexB, setCurrentPlaylistIndexB] = useState<number | null>(null);

  // Deck Refs for imperative control
  const deckARef = useRef<DeckHandle>(null);
  const deckBRef = useRef<DeckHandle>(null);

  // Initialize Audio Context on user interaction
  const initAudio = () => {
    if (engine) return;
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.value = masterVolume;
    
    setEngine({ context: ctx, masterGain: master });
    setIsStarted(true);
  };

  useEffect(() => {
    if (engine) {
      engine.masterGain.gain.setTargetAtTime(masterVolume, engine.context.currentTime, 0.1);
    }
  }, [masterVolume, engine]);

  // Calculate deck gains based on crossfader
  // Linear crossfade power curve
  const deckAGain = crossfader <= 0 ? 1 : 1 - Math.abs(crossfader);
  const deckBGain = crossfader >= 0 ? 1 : 1 - Math.abs(crossfader);

  // Fix: Move handleSync declaration before handleTimeUpdate
  const handleSync = useCallback((initiatingDeckId: 'A' | 'B') => {
    const deckA = deckARef.current;
    const deckB = deckBRef.current;

    if (!deckA || !deckB) {
      console.warn("Cannot sync: Both decks must be rendered.");
      return;
    }

    const bpmA = deckA.getBpm();
    const bpmB = deckB.getBpm();

    if (bpmA === null || bpmB === null) {
      console.warn("Cannot sync: BPM not detected for one or both tracks.");
      return;
    }

    if (bpmA === bpmB) {
      console.log("BPMs are already matched.");
      // Optionally reset playback rates to 1 if already matched? Or just leave them.
      return;
    }

    let slowerDeckRef: DeckHandle;
    let fasterBPM: number;
    let slowerBPM: number;
    let slowerDeckId: DeckId;

    if (bpmA < bpmB) {
      slowerDeckRef = deckA;
      slowerBPM = bpmA;
      fasterBPM = bpmB;
      slowerDeckId = 'A';
    } else {
      slowerDeckRef = deckB;
      slowerBPM = bpmB;
      fasterBPM = bpmA;
      slowerDeckId = 'B';
    }

    const newPlaybackRate = fasterBPM / slowerBPM;

    // Clamp playback rate to sensible limits (e.g., 0.5 to 1.5)
    const clampedRate = Math.max(0.5, Math.min(1.5, newPlaybackRate));

    slowerDeckRef.setPlaybackRate(clampedRate);
    console.log(`Deck ${slowerDeckId} (BPM ${slowerBPM}) synced to ${fasterBPM} BPM. Playback rate set to ${clampedRate.toFixed(2)}.`);

    // Note: Phase alignment is more complex and not implemented here.
    // It would typically involve adjusting currentTime to align beats once BPMs are matched.

  }, [deckARef, deckBRef]);

  // Automix Logic
  const handleTimeUpdate = useCallback(async (deckId: 'A' | 'B', currentTime: number, duration: number) => {
    if (!automixEnabled || !duration || duration === 0 || playlist.length === 0) return;

    // Trigger automix when 10 seconds remain
    const timeLeft = duration - currentTime;
    
    // Check if we need to transition
    if (deckId === activeDeck && timeLeft < 10 && timeLeft > 9) {
      const currentDeckIndex = deckId === 'A' ? currentPlaylistIndexA : currentPlaylistIndexB;
      if (currentDeckIndex === null) {
        console.warn(`Automix: No track loaded from playlist on ${deckId}.`);
        return;
      }

      const nextDeck = deckId === 'A' ? 'B' : 'A';
      const nextDeckRef = nextDeck === 'A' ? deckARef.current : deckBRef.current;
      
      if (nextDeckRef) {
         // Determine next track from playlist
         const nextTrackIndex = (currentDeckIndex + 1) % playlist.length;
         const nextTrack = playlist[nextTrackIndex];

         if (nextTrack) {
            console.log(`Automix: Loading next track '${nextTrack.title}' to Deck ${nextDeck}`);
            await nextDeckRef.setFileAndPlay(nextTrack.file); // Load the file
            // give a small delay for the track to load and be ready to play
            await new Promise(resolve => setTimeout(resolve, 500)); 
            nextDeckRef.play(); // Start playback of the next track

            if (nextDeck === 'A') {
              setCurrentPlaylistIndexA(nextTrackIndex);
            } else {
              setCurrentPlaylistIndexB(nextTrackIndex);
            }

            // Attempt to sync BPM if both tracks have detected BPMs
            // Now handleSync doesn't take targetBPM, it figures it out
            handleSync(nextDeck); 
            
            performAutomixTransition(nextDeck);
         } else {
            console.warn("Automix: No next track in playlist.");
         }
      }
    }
  }, [automixEnabled, activeDeck, playlist, currentPlaylistIndexA, currentPlaylistIndexB, crossfader, handleSync]);

  const performAutomixTransition = (targetDeck: 'A' | 'B') => {
    const durationMs = 5000; // 5 seconds
    const steps = 100;
    const intervalTime = durationMs / steps;
    const startValue = crossfader;
    const endValue = targetDeck === 'A' ? -1 : 1;
    const stepValue = (endValue - startValue) / steps;

    let step = 0;
    const interval = setInterval(() => {
      step++;
      setCrossfader(prev => {
        const next = prev + stepValue;
        // Clamp
        if (targetDeck === 'A' && next < -1) return -1;
        if (targetDeck === 'B' && next > 1) return 1;
        return next;
      });

      if (step >= steps) {
        clearInterval(interval);
        setActiveDeck(targetDeck);
        // Ensure the inactive deck pauses after transition completes
        const inactiveDeckRef = targetDeck === 'A' ? deckBRef.current : deckARef.current;
        inactiveDeckRef?.pause();
      }
    }, intervalTime);
  };

  const handleTrackEnd = (deckId: 'A' | 'B') => {
    if (automixEnabled && deckId === activeDeck && playlist.length > 0) {
       // Failsafe if timeupdate missed it, directly initiate next track load
       const currentDeckIndex = deckId === 'A' ? currentPlaylistIndexA : currentPlaylistIndexB;
       if (currentDeckIndex === null) return;

       const nextDeck = deckId === 'A' ? 'B' : 'A';
       const nextDeckRef = nextDeck === 'A' ? deckARef.current : deckBRef.current;

       if (nextDeckRef) {
          const nextTrackIndex = (currentDeckIndex + 1) % playlist.length;
          const nextTrack = playlist[nextTrackIndex];

          if (nextTrack) {
             console.log(`Automix (TrackEnd): Loading next track '${nextTrack.title}' to Deck ${nextDeck}`);
             nextDeckRef.setFileAndPlay(nextTrack.file);
             // Ensure it plays quickly after loading
             const playDelay = setTimeout(() => {
               nextDeckRef.play();
               if (nextDeck === 'A') {
                 setCurrentPlaylistIndexA(nextTrackIndex);
               } else {
                 setCurrentPlaylistIndexB(nextTrackIndex);
               }
               clearTimeout(playDelay);
             }, 500); // Small delay to allow file to be set
             
             // Attempt to sync BPM if both tracks have detected BPMs
             // Now handleSync doesn't take targetBPM, it figures it out
             handleSync(nextDeck);
             
             performAutomixTransition(nextDeck);
          }
       }
    } else if (deckId === activeDeck) { // If automix not enabled or playlist empty, just pause
      (deckId === 'A' ? deckARef.current : deckBRef.current)?.pause();
    }
  };

  // Callbacks for Decks
  const onDeckATrackLoaded = useCallback((file: File, bpm: number | null, duration: number, title: string) => {
    // This is called when a track finishes loading on Deck A
    console.log(`Deck A loaded: ${title}, BPM: ${bpm}, Duration: ${duration}`);
  }, []);

  const onDeckBTrackLoaded = useCallback((file: File, bpm: number | null, duration: number, title: string) => {
    // This is called when a track finishes loading on Deck B
    console.log(`Deck B loaded: ${title}, BPM: ${bpm}, Duration: ${duration}`);
  }, []);

  const onDeckAAddToPlaylist = useCallback((file: File, bpm: number | null, duration: number, title: string) => {
    addTrackToPlaylist(file, bpm, duration, title);
  }, [playlist]); // Added playlist to dependency array

  const onDeckBAddToPlaylist = useCallback((file: File, bpm: number | null, duration: number, title: string) => {
    addTrackToPlaylist(file, bpm, duration, title);
  }, [playlist]); // Added playlist to dependency array

  // Playlist management functions
  const addTrackToPlaylist = (file: File, bpm: number | null, duration: number, title: string) => {
    // Basic deduplication by file name
    if (!playlist.some(item => item.file.name === file.name)) {
      const newItem: PlaylistItem = {
        id: crypto.randomUUID(), // Unique ID for each playlist item
        file,
        title,
        duration,
        bpm,
      };
      setPlaylist(prev => [...prev, newItem]);
      console.log(`Added '${title}' to playlist.`);
    } else {
      console.log(`'${title}' is already in the playlist.`);
    }
  };

  const loadPlaylistItemToDeck = async (deckId: 'A' | 'B', trackId: string, index: number) => {
    const trackToLoad = playlist.find(item => item.id === trackId);
    if (trackToLoad) {
      const targetDeckRef = deckId === 'A' ? deckARef.current : deckBRef.current;
      if (targetDeckRef) {
        targetDeckRef.pause(); // Pause current track on deck
        await targetDeckRef.setFileAndPlay(trackToLoad.file); // Load new track
        // After loading, the deck's useEffect will re-initialize and call onTrackLoaded
        // which will update its internal state including BPM.
        
        // Update current playlist index for the deck
        if (deckId === 'A') {
          setCurrentPlaylistIndexA(index);
        } else {
          setCurrentPlaylistIndexB(index);
        }
        console.log(`Loaded '${trackToLoad.title}' to Deck ${deckId}`);
      }
    }
  };

  const removeTrackFromPlaylist = (trackId: string) => {
    setPlaylist(prev => prev.filter(item => item.id !== trackId));
    // Also reset currentPlaylistIndex if the removed track was loaded
    if (currentPlaylistIndexA !== null && playlist[currentPlaylistIndexA]?.id === trackId) {
      setCurrentPlaylistIndexA(null);
    }
    if (currentPlaylistIndexB !== null && playlist[currentPlaylistIndexB]?.id === trackId) {
      setCurrentPlaylistIndexB(null);
    }
  };


  if (!isStarted) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-zinc-950 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-zinc-800 via-zinc-950 to-black opacity-50"></div>
        <div className="z-10 text-center space-y-8">
          <div className="relative">
             <Disc size={120} className="text-cyan-500 animate-spin-slow mx-auto opacity-80" />
             <Disc size={120} className="text-rose-500 animate-spin-slow mx-auto opacity-80 absolute top-0 left-0 mix-blend-screen translate-x-2" style={{ animationDirection: 'reverse' }}/>
          </div>
          <h1 className="text-6xl font-bold tracking-tighter text-white">Virtuoso<span className="text-cyan-500">Mix</span></h1>
          <p className="text-zinc-400 max-w-md mx-auto">Professional Dual-Deck Audio Engine. <br/> Please enable audio to proceed.</p>
          <button 
            onClick={initAudio}
            className="px-8 py-4 bg-white text-black font-bold text-lg rounded-full hover:scale-105 transition-transform shadow-[0_0_40px_-10px_rgba(255,255,255,0.3)]"
          >
            INITIALIZE SYSTEM
          </button>
        </div>
      </div>
    );
  }

  const formatTime = (time: number) => {
    const min = Math.floor(time / 60);
    const sec = Math.floor(time % 60);
    return `${min}:${sec.toString().padStart(2, '0')}`;
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-white font-sans">
      {/* Header / Top Bar */}
      <header className="h-16 border-b border-zinc-800 bg-zinc-900 flex items-center justify-between px-6 shrink-0 z-20 shadow-lg">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-md flex items-center justify-center">
            <Volume2 size={20} className="text-white" />
          </div>
          <span className="font-bold text-xl tracking-tight">Virtuoso<span className="text-cyan-500">Mix</span></span>
        </div>
        
        {/* Master Output & Automix Controls */}
        <div className="flex items-center gap-8">
           <div className="flex items-center gap-3 bg-black/30 p-2 rounded-lg border border-zinc-800/50">
              <span className="text-xs font-bold text-zinc-500">MASTER</span>
              <input 
                type="range" 
                min="0" max="1" step="0.01" 
                value={masterVolume}
                onChange={(e) => setMasterVolume(parseFloat(e.target.value))}
                className="w-32 h-1 bg-zinc-700 rounded-lg appearance-none cursor-pointer"
              />
           </div>

           <button 
             onClick={() => setAutomixEnabled(!automixEnabled)}
             className={`flex items-center gap-2 px-4 py-2 rounded-full border transition-all ${automixEnabled ? 'bg-indigo-500/20 border-indigo-500 text-indigo-400 shadow-[0_0_15px_rgba(99,102,241,0.3)]' : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:bg-zinc-700'}`}
           >
             <Zap size={16} fill={automixEnabled ? "currentColor" : "none"} />
             <span className="text-xs font-bold">AUTOMIX {automixEnabled ? 'ON' : 'OFF'}</span>
           </button>
        </div>
        
        <div className="flex items-center gap-4 text-zinc-400">
           <LayoutDashboard size={20} className="hover:text-white cursor-pointer" />
           <Settings size={20} className="hover:text-white cursor-pointer" />
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 p-6 grid grid-cols-12 gap-6 min-h-0">
        
        {/* Deck A */}
        <div className="col-span-5 h-full min-h-0 flex flex-col">
           <Deck 
             id="A" 
             ref={deckARef}
             audioContext={engine?.context || null} 
             masterGainNode={engine?.masterGain || null}
             crossfaderGain={deckAGain}
             automixActive={automixEnabled}
             onTrackEnd={() => handleTrackEnd('A')}
             onTimeUpdate={(c, d) => handleTimeUpdate('A', c, d)}
             color="#06b6d4"
             onSync={() => handleSync('A')} // Updated
             onTrackLoaded={onDeckATrackLoaded}
             onAddToPlaylist={onDeckAAddToPlaylist}
             initialFile={null} // Controlled by loadPlaylistItemToDeck
           />
        </div>

        {/* Mixer Section */}
        <div className="col-span-2 h-full bg-zinc-900 rounded-xl border border-zinc-800 flex flex-col items-center py-6 px-2 shadow-2xl relative">
           
           {/* Mixer Header */}
           <div className="mb-6 text-center">
             <span className="text-xs font-bold text-zinc-500 tracking-widest">MIXER</span>
           </div>

           {/* Levels Visual (Fake) */}
           <div className="flex gap-4 h-32 mb-6 w-full justify-center px-4">
              <div className="w-4 h-full bg-zinc-950 rounded border border-zinc-800 relative overflow-hidden">
                <div 
                   className="absolute bottom-0 w-full bg-cyan-500 transition-all duration-75" 
                   style={{ height: `${(deckARef.current?.isPlaying ? deckARef.current?.getCurrentFile() ? 0.8 : 0 : 0) * deckAGain * 100}%`, opacity: 0.6 }}
                ></div>
              </div>
              <div className="w-4 h-full bg-zinc-950 rounded border border-zinc-800 relative overflow-hidden">
                <div 
                   className="absolute bottom-0 w-full bg-rose-500 transition-all duration-75"
                   style={{ height: `${(deckBRef.current?.isPlaying ? deckBRef.current?.getCurrentFile() ? 0.8 : 0 : 0) * deckBGain * 100}%`, opacity: 0.6 }}
                ></div>
              </div>
           </div>

           {/* Crossfader */}
           <div className="mt-auto w-full px-4 mb-4">
              <div className="relative h-12 bg-zinc-950 rounded-lg border border-zinc-800 flex items-center px-4">
                 <input 
                   type="range"
                   min="-1"
                   max="1"
                   step="0.01"
                   value={crossfader}
                   onChange={(e) => {
                     setCrossfader(parseFloat(e.target.value));
                     // Disable automix manual override if user touches fader? 
                     // For now, keep it simple.
                   }}
                   className="w-full h-full opacity-0 absolute z-20 cursor-pointer"
                 />
                 {/* Visual Fader Handle */}
                 <div className="w-full h-1 bg-zinc-800 rounded relative">
                   <div className="absolute h-1 bg-gradient-to-r from-cyan-500 to-rose-500 opacity-20 w-full rounded"></div>
                   <div 
                     className="absolute top-1/2 -translate-y-1/2 w-8 h-8 bg-zinc-300 rounded shadow-lg border border-zinc-400 z-10 pointer-events-none transition-all duration-75 ease-out"
                     style={{ left: `calc(${((crossfader + 1) / 2) * 100}% - 16px)` }}
                   >
                     <div className="w-0.5 h-4 bg-zinc-400 mx-auto mt-2"></div>
                   </div>
                 </div>
              </div>
              <div className="flex justify-between text-[10px] font-bold text-zinc-500 mt-2 px-1">
                 <span className="text-cyan-500">DECK A</span>
                 <span className="text-rose-500">DECK B</span>
              </div>
           </div>

        </div>

        {/* Deck B */}
        <div className="col-span-5 h-full min-h-0 flex flex-col">
           <Deck 
             id="B" 
             ref={deckBRef}
             audioContext={engine?.context || null} 
             masterGainNode={engine?.masterGain || null}
             crossfaderGain={deckBGain}
             automixActive={automixEnabled}
             onTrackEnd={() => handleTrackEnd('B')}
             onTimeUpdate={(c, d) => handleTimeUpdate('B', c, d)}
             color="#f43f5e"
             onSync={() => handleSync('B')} // Updated
             onTrackLoaded={onDeckBTrackLoaded}
             onAddToPlaylist={onDeckBAddToPlaylist}
             initialFile={null} // Controlled by loadPlaylistItemToDeck
           />
        </div>

      </main>

      {/* Library / Footer (Playlist) */}
      <footer className="h-48 bg-zinc-900 border-t border-zinc-800 p-4 shrink-0 overflow-y-auto scrollbar-hide">
         <div className="flex items-center gap-2 mb-3 text-zinc-500 text-xs font-bold uppercase tracking-wider">
            <LayoutDashboard size={14} /> Playlist ({playlist.length} Tracks)
         </div>
         {playlist.length === 0 ? (
           <div className="w-full h-full bg-zinc-950 rounded border border-zinc-800 p-4 flex items-center justify-center text-zinc-600 border-dashed">
              <span className="text-sm">Add tracks to your playlist using the "ADD" button on each deck.</span>
           </div>
         ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {playlist.map((item, index) => (
                <div key={item.id} className={`bg-zinc-800 rounded-lg p-3 border ${index === currentPlaylistIndexA ? 'border-deckA shadow-glow-a' : index === currentPlaylistIndexB ? 'border-deckB shadow-glow-b' : 'border-zinc-700'} flex flex-col justify-between`}>
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-bold text-sm text-white truncate max-w-[calc(100%-70px)]">{item.title}</span>
                    <button 
                      onClick={() => removeTrackFromPlaylist(item.id)} 
                      className="text-zinc-500 hover:text-red-400 text-xs"
                      title="Remove from playlist"
                    >
                      &times;
                    </button>
                  </div>
                  <div className="flex justify-between items-center text-xs font-mono text-zinc-400 mb-3">
                    <span>{item.bpm ? `${item.bpm} BPM` : 'N/A BPM'}</span>
                    <span>{formatTime(item.duration)}</span>
                  </div>
                  <div className="flex gap-2">
                    <button 
                      onClick={() => loadPlaylistItemToDeck('A', item.id, index)} 
                      className="flex-1 bg-cyan-600/30 hover:bg-cyan-600/50 text-deckA px-2 py-1 rounded text-xs font-bold transition-colors flex items-center justify-center gap-1"
                    >
                      <Play size={12} fill="currentColor"/> DECK A
                    </button>
                    <button 
                      onClick={() => loadPlaylistItemToDeck('B', item.id, index)} 
                      className="flex-1 bg-rose-600/30 hover:bg-rose-600/50 text-deckB px-2 py-1 rounded text-xs font-bold transition-colors flex items-center justify-center gap-1"
                    >
                      <Play size={12} fill="currentColor"/> DECK B
                    </button>
                  </div>
                </div>
              ))}
            </div>
         )}
      </footer>
    </div>
  );
};

export default App;