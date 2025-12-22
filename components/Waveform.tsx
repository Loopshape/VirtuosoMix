import React, { useEffect, useRef, useMemo, useState, useCallback } from 'react';

interface WaveformProps {
  buffer: AudioBuffer | null;
  currentTime: number;
  duration: number;
  color: string;
  hotCues: (number | null)[];
  loopIn: number | null;
  loopOut: number | null;
  bpm: number | null;
  showGrid: boolean;
  onLoopChange: (inPoint: number | null, outPoint: number | null) => void;
  onCueChange: (index: number, time: number) => void;
}

const Waveform: React.FC<WaveformProps> = ({ 
  buffer, 
  currentTime, 
  duration, 
  color, 
  hotCues, 
  loopIn, 
  loopOut, 
  bpm,
  showGrid,
  onLoopChange,
  onCueChange
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Viewport State
  const [zoom, setZoom] = useState(1);
  const [viewOffset, setViewOffset] = useState(0); // Start time of the visible area
  const [hoveredCue, setHoveredCue] = useState<{ index: number; x: number; time: number } | null>(null);

  // Dragging State
  const [dragTarget, setDragTarget] = useState<'loopIn' | 'loopOut' | { type: 'cue', index: number } | 'scroll' | null>(null);
  const [dragStartX, setDragStartX] = useState(0);

  // Reset zoom/offset when track changes
  useEffect(() => {
    setZoom(1);
    setViewOffset(0);
  }, [buffer]);

  // Generate Peaks (High Res for main view, Low Res for minimap)
  const { highResPeaks, lowResPeaks } = useMemo(() => {
    if (!buffer) return { highResPeaks: [], lowResPeaks: [] };

    const channelData = buffer.getChannelData(0);
    
    // Low Res (Minimap) - Fixed count
    const lowResCount = 200;
    const lowResBlock = Math.floor(channelData.length / lowResCount);
    const lowRes = [];
    for (let i = 0; i < lowResCount; i++) {
      let sum = 0;
      const start = i * lowResBlock;
      for (let j = 0; j < lowResBlock; j++) sum += Math.abs(channelData[start + j]);
      lowRes.push(sum / lowResBlock);
    }

    // High Res (Zoomable) - More density
    const highResCount = 2000;
    const highResBlock = Math.floor(channelData.length / highResCount);
    const highRes = [];
    for (let i = 0; i < highResCount; i++) {
        let sum = 0;
        const start = i * highResBlock;
        for (let j = 0; j < highResBlock; j++) sum += Math.abs(channelData[start + j]);
        highRes.push(sum / highResBlock);
    }
    
    const max = Math.max(...lowRes, ...highRes, 0.001); // Avoid div by zero
    return {
        highResPeaks: highRes.map(p => p / max),
        lowResPeaks: lowRes.map(p => p / max)
    };
  }, [buffer]);

  // Keep playhead in view during playback if not manually scrolling/dragging
  useEffect(() => {
      if (dragTarget) return; // Don't auto-scroll while dragging things
      
      // Calculate visible time range
      const visibleDuration = duration / zoom;
      const endTime = viewOffset + visibleDuration;

      // If playhead moves near the edge (90%), scroll forward
      if (currentTime > endTime * 0.95 && endTime < duration) {
          const newOffset = Math.min(duration - visibleDuration, currentTime - visibleDuration * 0.1);
          setViewOffset(Math.max(0, newOffset));
      } else if (currentTime < viewOffset) {
          // If playhead jumped back before view
          setViewOffset(Math.max(0, currentTime - visibleDuration * 0.1));
      }
  }, [currentTime, duration, zoom, dragTarget]); // Removed viewOffset from deps to avoid fighting user scroll

  // Draw Function
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !buffer) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const minimapHeight = 10;
    const mainWaveHeight = height - minimapHeight - 2; // -2 for gap

    ctx.clearRect(0, 0, width, height);

    // --- Helper: Time to X ---
    const visibleDuration = duration / zoom;
    const timeToX = (t: number) => ((t - viewOffset) / visibleDuration) * width;
    const xToTime = (x: number) => (x / width) * visibleDuration + viewOffset;

    // --- 1. Draw Beat Grid ---
    if (showGrid && bpm && bpm > 0) {
        const beatDuration = 60 / bpm;
        // Find first beat in view
        // Assuming first beat is at 0.0 for now (simple grid)
        const startBeatIndex = Math.floor(viewOffset / beatDuration);
        const endBeatIndex = Math.ceil((viewOffset + visibleDuration) / beatDuration);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = startBeatIndex; i <= endBeatIndex; i++) {
            const beatTime = i * beatDuration;
            const x = timeToX(beatTime);
            // Draw 4th beat stronger?
            if (i % 4 === 0) {
                ctx.moveTo(x, 0);
                ctx.lineTo(x, mainWaveHeight);
            } else {
                ctx.moveTo(x, mainWaveHeight * 0.25);
                ctx.lineTo(x, mainWaveHeight * 0.75);
            }
        }
        ctx.stroke();
    }

    // --- 2. Draw Main Waveform ---
    const totalBars = highResPeaks.length;
    // Map viewOffset/visibleDuration to indices in highResPeaks
    const startIndex = Math.floor((viewOffset / duration) * totalBars);
    const endIndex = Math.ceil(((viewOffset + visibleDuration) / duration) * totalBars);
    
    // We only iterate the visible bars to save performance
    const visibleBars = highResPeaks.slice(Math.max(0, startIndex), Math.min(totalBars, endIndex));
    const barWidth = width / visibleBars.length; // Dynamic width based on zoom
    const gap = Math.max(0, barWidth * 0.1); 

    visibleBars.forEach((peak, i) => {
        // Calculate original index to check progress
        const originalIndex = Math.max(0, startIndex) + i;
        const peakTime = (originalIndex / totalBars) * duration;
        
        const x = i * barWidth;
        const barH = peak * mainWaveHeight;
        const y = (mainWaveHeight - barH) / 2;

        ctx.fillStyle = peakTime <= currentTime ? color : '#3f3f46';
        ctx.fillRect(x, y, barWidth - gap, barH);
    });

    // --- 3. Draw Loop Region ---
    if (loopIn !== null && loopOut !== null) {
        const x1 = timeToX(loopIn);
        const x2 = timeToX(loopOut);
        
        // Only draw if roughly in view
        if (x2 > 0 && x1 < width) {
            const regionW = x2 - x1;
            
            // Highlight
            ctx.fillStyle = 'rgba(99, 102, 241, 0.25)';
            ctx.fillRect(x1, 0, regionW, mainWaveHeight);

            // Lines & Handles
            ctx.lineWidth = 2;
            
            // In Handle
            ctx.strokeStyle = '#818cf8'; // Indigo
            ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1, mainWaveHeight); ctx.stroke();
            // Handle Triangle
            ctx.fillStyle = '#818cf8';
            ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1+6, 0); ctx.lineTo(x1, 8); ctx.fill();

            // Out Handle
            ctx.beginPath(); ctx.moveTo(x2, 0); ctx.lineTo(x2, mainWaveHeight); ctx.stroke();
            // Handle Triangle
            ctx.beginPath(); ctx.moveTo(x2, 0); ctx.lineTo(x2-6, 0); ctx.lineTo(x2, 8); ctx.fill();
        }
    }

    // --- 4. Draw Hot Cues ---
    const cueColors = ['#ef4444', '#eab308', '#22c55e', '#3b82f6'];
    hotCues.forEach((cueTime, index) => {
        if (cueTime !== null) {
            const x = timeToX(cueTime);
            if (x >= -5 && x <= width + 5) {
                const c = cueColors[index % 4];
                ctx.strokeStyle = c;
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, mainWaveHeight);
                ctx.stroke();

                // Flag Head
                ctx.fillStyle = c;
                ctx.beginPath();
                ctx.moveTo(x, mainWaveHeight - 12);
                ctx.lineTo(x + 10, mainWaveHeight - 16);
                ctx.lineTo(x, mainWaveHeight - 20);
                ctx.fill();
                
                // Number
                ctx.fillStyle = 'white';
                ctx.font = '9px monospace';
                ctx.textAlign = 'left';
                ctx.fillText((index + 1).toString(), x + 2, mainWaveHeight - 2);
            }
        }
    });

    // --- 5. Draw Playhead ---
    const playheadX = timeToX(currentTime);
    if (playheadX >= 0 && playheadX <= width) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(playheadX, 0);
        ctx.lineTo(playheadX, mainWaveHeight);
        ctx.stroke();
    }

    // --- 6. Draw Minimap (Bottom) ---
    const mmY = height - minimapHeight;
    ctx.fillStyle = '#18181b'; // Dark BG
    ctx.fillRect(0, mmY, width, minimapHeight);
    
    // Draw tiny waveform
    const mmBarWidth = width / lowResPeaks.length;
    ctx.fillStyle = '#52525b'; // Zinc-600
    lowResPeaks.forEach((p, i) => {
        const h = p * minimapHeight;
        ctx.fillRect(i * mmBarWidth, mmY + (minimapHeight - h)/2, mmBarWidth, h);
    });

    // Draw Viewport Rect on Minimap
    const mmViewX = (viewOffset / duration) * width;
    const mmViewW = (visibleDuration / duration) * width;
    
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1;
    ctx.fillRect(mmViewX, mmY, Math.max(2, mmViewW), minimapHeight);
    ctx.strokeRect(mmViewX, mmY, Math.max(2, mmViewW), minimapHeight);


  }, [buffer, currentTime, duration, zoom, viewOffset, color, hotCues, loopIn, loopOut, bpm, showGrid, highResPeaks, lowResPeaks]);


  // Interaction Handlers
  const handleWheel = (e: React.WheelEvent) => {
      // Prevent page scroll
      // e.preventDefault(); // Can't prevent default in passive React event, handled by styling usually
      
      const sensitivity = 0.001;
      const newZoom = Math.min(10, Math.max(1, zoom + e.deltaY * -sensitivity));
      
      // Attempt to zoom towards mouse position? Simplified: Zoom center
      // Calculate where the center was
      const visibleDuration = duration / zoom;
      const centerTime = viewOffset + visibleDuration / 2;
      
      const newVisibleDuration = duration / newZoom;
      const newOffset = Math.max(0, Math.min(duration - newVisibleDuration, centerTime - newVisibleDuration / 2));
      
      setZoom(newZoom);
      setViewOffset(newOffset);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!duration || !buffer || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    const visibleDuration = duration / zoom;
    const clickTime = (x / rect.width) * visibleDuration + viewOffset;
    
    const HIT_TOLERANCE_PX = 8;
    const hitToleranceTime = (HIT_TOLERANCE_PX / rect.width) * visibleDuration;

    // Check Loop Handles
    if (loopIn !== null && Math.abs(clickTime - loopIn) < hitToleranceTime) {
        setDragTarget('loopIn');
        setDragStartX(x);
        return;
    }
    if (loopOut !== null && Math.abs(clickTime - loopOut) < hitToleranceTime) {
        setDragTarget('loopOut');
        setDragStartX(x);
        return;
    }

    // Check Cues
    const clickedCueIndex = hotCues.findIndex(c => c !== null && Math.abs(clickTime - c) < hitToleranceTime);
    if (clickedCueIndex !== -1) {
        setDragTarget({ type: 'cue', index: clickedCueIndex });
        return;
    }

    // Hit test Minimap -> Scroll Jump
    if (y > rect.height - 12) {
        // Clicked minimap
        const newTimeRatio = x / rect.width;
        const newOffset = Math.max(0, Math.min(duration - visibleDuration, newTimeRatio * duration - visibleDuration / 2));
        setViewOffset(newOffset);
        setDragTarget('scroll'); // Allow dragging on minimap
        return;
    }

    // Default: Nothing clicked, maybe seek? Parent handles seek on click usually, 
    // but deck.tsx handles seek on a separate div. 
    // Let's allow dragging waveform to scroll (pan).
    setDragTarget('scroll');
    setDragStartX(e.clientX); // Screen X for smooth panning
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !duration) return;

    // Hover detection (for tooltips)
    if (!dragTarget) {
        const visibleDuration = duration / zoom;
        const hoverX = e.clientX - rect.left;
        const hoverTime = (hoverX / rect.width) * visibleDuration + viewOffset;
        
        // Simple proximity
        let found = null;
        const tolerance = (10 / rect.width) * visibleDuration;
        
        hotCues.forEach((cue, index) => {
            if (cue !== null && Math.abs(hoverTime - cue) < tolerance) {
                found = { index, x: hoverX, time: cue };
            }
        });
        setHoveredCue(found);
    } else {
        setHoveredCue(null);
    }

    // Drag Logic
    if (dragTarget) {
        const visibleDuration = duration / zoom;
        
        if (dragTarget === 'scroll') {
             // If dragging minimap or main wave
             // Simplified: just implement pan on main wave for now
             const deltaX = e.clientX - dragStartX;
             const timeDelta = (deltaX / rect.width) * visibleDuration;
             // Inverse: drag left moves time right
             const newOffset = Math.max(0, Math.min(duration - visibleDuration, viewOffset - timeDelta));
             setViewOffset(newOffset);
             setDragStartX(e.clientX);
             return;
        }

        const mouseX = e.clientX - rect.left;
        const newTime = Math.max(0, Math.min(duration, (mouseX / rect.width) * visibleDuration + viewOffset));

        if (dragTarget === 'loopIn') {
             if (loopOut !== null && newTime < loopOut) {
                 onLoopChange(newTime, loopOut);
             }
        } else if (dragTarget === 'loopOut') {
             if (loopIn !== null && newTime > loopIn) {
                 onLoopChange(loopIn, newTime);
             }
        } else if (typeof dragTarget === 'object' && dragTarget.type === 'cue') {
             onCueChange(dragTarget.index, newTime);
        }
    }
  };

  const handleMouseUp = () => {
    setDragTarget(null);
  };
  
  const handleMouseLeave = () => {
      setDragTarget(null);
      setHoveredCue(null);
  };

  const formatTime = (time: number) => {
    const min = Math.floor(time / 60);
    const sec = Math.floor(time % 60);
    const ms = Math.floor((time % 1) * 100);
    return `${min}:${sec.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
  };

  if (!buffer) {
     return (
        <div className="w-full h-12 bg-zinc-900 rounded border border-zinc-800 flex items-center justify-center">
            <span className="text-xs text-zinc-600 font-mono">NO DATA</span>
        </div>
     );
  }

  return (
    <div className="relative" ref={containerRef}>
        <canvas 
          ref={canvasRef} 
          width={600} 
          height={80} // Increased height for minimap
          className={`w-full h-20 rounded bg-zinc-950 border border-zinc-800 touch-none select-none ${dragTarget ? 'cursor-grabbing' : 'cursor-grab'}`}
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
        />
        
        {/* Zoom Indicator/Controls Overlay? No, implied by UI */}
        
        {hoveredCue && (
            <div 
                className="absolute -top-8 bg-zinc-800 text-white text-[10px] px-2 py-1 rounded shadow-lg border border-zinc-700 font-mono pointer-events-none z-10 whitespace-nowrap"
                style={{ 
                    left: hoveredCue.x, 
                    transform: 'translateX(-50%)' 
                }}
            >
                <div className="flex items-center gap-2">
                    <span 
                        className="w-2 h-2 rounded-full inline-block"
                        style={{ backgroundColor: ['#ef4444', '#eab308', '#22c55e', '#3b82f6'][hoveredCue.index % 4] }}
                    ></span>
                    <b>CUE {hoveredCue.index + 1}</b>
                    <span className="text-zinc-400">|</span>
                    <span>{formatTime(hoveredCue.time)}</span>
                </div>
                <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-zinc-800"></div>
            </div>
        )}
    </div>
  );
};

export default Waveform;
