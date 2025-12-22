import React, { useEffect, useRef, useMemo } from 'react';

interface WaveformProps {
  buffer: AudioBuffer | null;
  currentTime: number;
  duration: number;
  color: string;
}

const Waveform: React.FC<WaveformProps> = ({ buffer, currentTime, duration, color }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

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

    peaks.forEach((peak, index) => {
      const x = index * barWidth;
      const barHeight = peak * height;
      const y = (height - barHeight) / 2;
      
      ctx.fillStyle = index <= progressIndex ? color : '#3f3f46'; // Active vs Inactive color
      
      // Draw rounded rect manually or simple rect
      ctx.fillRect(x, y, barWidth - gap, barHeight);
    });
    
    // Draw Playhead Line
    const playheadX = progress * width;
    ctx.beginPath();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

  }, [peaks, currentTime, duration, color]);

  if (!buffer) {
     return (
        <div className="w-full h-12 bg-zinc-900 rounded border border-zinc-800 flex items-center justify-center">
            <span className="text-xs text-zinc-600 font-mono">NO DATA</span>
        </div>
     );
  }

  return (
    <canvas 
      ref={canvasRef} 
      width={600} 
      height={64} 
      className="w-full h-16 rounded bg-zinc-950 border border-zinc-800"
    />
  );
};

export default Waveform;
