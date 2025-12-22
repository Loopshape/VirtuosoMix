import React, { useEffect, useRef, useMemo, useState } from 'react';

interface WaveformProps {
  buffer: AudioBuffer | null;
  currentTime: number;
  duration: number;
  color: string;
  hotCues: (number | null)[];
  loopIn: number | null;
  loopOut: number | null;
  bpm: number | null;
}

const Waveform: React.FC<WaveformProps> = ({ 
  buffer, 
  currentTime, 
  duration, 
  color, 
  hotCues, 
  loopIn, 
  loopOut, 
  bpm 
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoveredCue, setHoveredCue] = useState<{ index: number; x: number; time: number } | null>(null);

  // Generate peaks once when buffer changes
  const peaks = useMemo(() => {
    if (!buffer) return null;

    const channelData = buffer.getChannelData(0);
    const samples = 200; // Number of bars to draw
    const blockSize = Math.floor(channelData.length / samples);
    const calculatedPeaks = [];

    for (let i = 0; i < samples; i++) {
      const start = i * blockSize;
      let sum = 0;
      for (let j = 0; j < blockSize; j++) {
        sum += Math.abs(channelData[start + j]);
      }
      calculatedPeaks.push(sum / blockSize);
    }
    
    // Normalize peaks
    const max = Math.max(...calculatedPeaks);
    return calculatedPeaks.map(p => p / max);
  }, [buffer]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    
    ctx.clearRect(0, 0, width, height);
    
    const barWidth = width / peaks.length;
    const gap = 1;
    const progress = duration > 0 ? currentTime / duration : 0;
    const progressIndex = Math.floor(progress * peaks.length);

    // Draw Bars
    peaks.forEach((peak, index) => {
      const x = index * barWidth;
      const barHeight = peak * height;
      const y = (height - barHeight) / 2;
      
      ctx.fillStyle = index <= progressIndex ? color : '#3f3f46'; // Active vs Inactive color
      
      // Draw rounded rect manually or simple rect
      ctx.fillRect(x, y, barWidth - gap, barHeight);
    });

    // Draw Loop Region
    if (loopIn !== null && loopOut !== null && duration > 0) {
        const x1 = (loopIn / duration) * width;
        const x2 = (loopOut / duration) * width;
        const regionWidth = x2 - x1;

        if (regionWidth > 0) {
            // Highlight Background
            ctx.fillStyle = 'rgba(99, 102, 241, 0.3)'; // Indigo highlight
            ctx.fillRect(x1, 0, regionWidth, height);

            // Boundary Lines
            ctx.strokeStyle = '#818cf8'; // Indigo-400
            ctx.lineWidth = 1;
            
            // In Point
            ctx.beginPath();
            ctx.moveTo(x1, 0);
            ctx.lineTo(x1, height);
            ctx.stroke();

            // Out Point
            ctx.beginPath();
            ctx.moveTo(x2, 0);
            ctx.lineTo(x2, height);
            ctx.stroke();

            // Loop Label (Beats)
            if (bpm) {
                const loopDuration = loopOut - loopIn;
                const beats = Math.round(loopDuration * (bpm / 60));
                if (beats > 0) {
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 10px monospace';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.shadowColor = 'rgba(0,0,0,0.8)';
                    ctx.shadowBlur = 4;
                    ctx.fillText(`${beats} BEATS`, x1 + regionWidth / 2, height / 2);
                    ctx.shadowBlur = 0; // Reset shadow
                }
            }
        }
    }
    
    // Draw Playhead Line
    const playheadX = progress * width;
    ctx.beginPath();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

    // Draw Hot Cues
    hotCues.forEach((cueTime, index) => {
        if (cueTime !== null && duration > 0) {
            const cx = (cueTime / duration) * width;
            const cueColor = index === 0 ? '#ef4444' : index === 1 ? '#eab308' : index === 2 ? '#22c55e' : '#3b82f6';
            
            // Line
            ctx.beginPath();
            ctx.strokeStyle = cueColor;
            ctx.lineWidth = 1;
            ctx.moveTo(cx, 0);
            ctx.lineTo(cx, height);
            ctx.stroke();

            // Marker head
            ctx.fillStyle = cueColor;
            ctx.beginPath();
            ctx.moveTo(cx - 3, 0);
            ctx.lineTo(cx + 3, 0);
            ctx.lineTo(cx, 6);
            ctx.fill();

            // Number
            ctx.fillStyle = '#ffffff';
            ctx.font = '8px monospace';
            ctx.textAlign = 'left';
            ctx.fillText((index + 1).toString(), cx - 2, height - 2);
        }
    });

  }, [peaks, currentTime, duration, color, hotCues, loopIn, loopOut, bpm]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!duration || duration === 0) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      
      const mouseX = e.clientX - rect.left;
      const width = rect.width;
      
      let found = null;
      // Check cues proximity (10px tolerance)
      hotCues.forEach((cue, index) => {
          if (cue !== null) {
              const cueX = (cue / duration) * width;
              if (Math.abs(mouseX - cueX) < 10) {
                  found = { index, x: cueX, time: cue };
              }
          }
      });
      setHoveredCue(found);
  };
  
  const handleMouseLeave = () => setHoveredCue(null);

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
    <div className="relative">
        <canvas 
          ref={canvasRef} 
          width={600} 
          height={64} 
          className="w-full h-16 rounded bg-zinc-950 border border-zinc-800 cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        />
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
                        style={{ backgroundColor: hoveredCue.index === 0 ? '#ef4444' : hoveredCue.index === 1 ? '#eab308' : hoveredCue.index === 2 ? '#22c55e' : '#3b82f6' }}
                    ></span>
                    <b>CUE {hoveredCue.index + 1}</b>
                    <span className="text-zinc-400">|</span>
                    <span>{formatTime(hoveredCue.time)}</span>
                </div>
                {/* Little triangle arrow */}
                <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-zinc-800"></div>
            </div>
        )}
    </div>
  );
};

export default Waveform;
