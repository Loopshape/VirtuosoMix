import React, { useState, useEffect, useRef, useCallback } from 'react';

interface ControlKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (val: number) => void;
  color?: string;
  size?: number;
  defaultValue?: number;
  formatValue?: (val: number) => string;
}

const ControlKnob: React.FC<ControlKnobProps> = ({
  label,
  value,
  min,
  max,
  onChange,
  color = '#a1a1aa',
  size = 64,
  defaultValue = 0,
  formatValue
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const startY = useRef<number>(0);
  const startValue = useRef<number>(0);

  // Convert value to degrees (approx -135 to 135)
  const percent = (value - min) / (max - min);
  const degrees = percent * 270 - 135;

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    startY.current = e.clientY;
    startValue.current = value;
    document.body.style.cursor = 'ns-resize';
  };

  const handleDoubleClick = () => {
    onChange(defaultValue);
  };

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isDragging) return;
    const deltaY = startY.current - e.clientY;
    const range = max - min;
    const sensitivity = 0.005 * range; // Adjust sensitivity based on range
    
    let newValue = startValue.current + deltaY * sensitivity;
    newValue = Math.max(min, Math.min(max, newValue));
    
    onChange(newValue);
  }, [isDragging, max, min, onChange]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    document.body.style.cursor = 'default';
  }, []);

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, handleMouseMove, handleMouseUp]);

  return (
    <div className="flex flex-col items-center gap-1 group/knob">
      <div 
        className="relative select-none cursor-ns-resize"
        style={{ width: size, height: size }}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
      >
        <svg width={size} height={size} viewBox="0 0 100 100">
          {/* Background Track */}
          <circle
            cx="50"
            cy="50"
            r="40"
            fill="none"
            stroke="#27272a"
            strokeWidth="8"
            strokeDasharray="251.2"
            strokeDashoffset="62.8" // Open at bottom
            transform="rotate(135 50 50)"
          />
          {/* Value Indicator */}
          <circle
            cx="50"
            cy="50"
            r="40"
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeDasharray="251.2"
            strokeDashoffset={251.2 * (1 - percent * 0.75)} 
            transform="rotate(135 50 50)"
            className="transition-all duration-75 ease-out"
          />
          {/* Knob Body */}
          {/* Center Indicator */}
          <line
            x1="50"
            y1="50"
            x2="50"
            y2="15"
            stroke="white"
            strokeWidth="3"
            strokeLinecap="round"
            transform={`rotate(${degrees} 50 50)`}
            className="transition-transform duration-75 ease-out"
          />
        </svg>
        
        {/* Hover Value Tooltip */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/knob:opacity-100 transition-opacity pointer-events-none bg-black/80 rounded-full backdrop-blur-sm">
             <span className="text-[10px] font-mono font-bold text-white">
               {formatValue ? formatValue(value) : Math.round(value)}
             </span>
        </div>
      </div>
      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 select-none">
        {label}
      </span>
    </div>
  );
};

export default ControlKnob;
