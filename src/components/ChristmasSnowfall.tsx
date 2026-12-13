import { useState, useEffect, useRef } from 'react';
import { Snowflake } from 'lucide-react';

interface ChristmasSnowfallProps {
  enabled?: boolean;
  intensity?: 'light' | 'medium' | 'heavy';
}

export function ChristmasSnowfall({ enabled = true, intensity = 'medium' }: ChristmasSnowfallProps) {
  const [flakes, setFlakes] = useState<Array<{
    id: number;
    x: number;
    y: number;
    size: number;
    speed: number;
    sway: number;
    opacity: number;
    delay: number;
  }>>(() => []);
  const animationRef = useRef<number | null>(null);

  const counts = { light: 15, medium: 30, heavy: 50 };

  useEffect(() => {
    if (!enabled) { setFlakes([]); return; }

    const newFlakes = Array.from({ length: counts[intensity] }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      y: Math.random() * 100 - 20,
      size: Math.random() * (intensity === 'heavy' ? 12 : 8) + (intensity === 'light' ? 3 : 4),
      speed: Math.random() * 0.4 + 0.1,
      sway: (Math.random() - 0.5) * 0.8,
      opacity: Math.random() * 0.4 + 0.3,
      delay: Math.random() * 5,
    }));
    setFlakes(newFlakes);
  }, [enabled, intensity]);

  useEffect(() => {
    if (!enabled) return;
    const animate = () => {
      setFlakes(prev => prev.map(f => ({
        ...f,
        y: f.y + f.speed,
        x: f.x + Math.sin(Date.now() / 1000 + f.id) * f.sway * 0.02,
      })).map(f => f.y > 105 ? { ...f, y: -5, x: Math.random() * 100 } : f));
      animationRef.current = requestAnimationFrame(animate);
    };
    animationRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationRef.current!);
  }, [enabled]);

  // Inyectar keyframes de caída de nieve
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = `
      @keyframes snow-fall {
        0% { transform: translateY(-20px) rotate(0deg); opacity: 1; }
        100% { transform: translateY(120vh) rotate(360deg); opacity: 0; }
      }
    `;
    document.head.appendChild(style);
    return () => { document.head.removeChild(style); };
  }, []);

  if (!enabled || flakes.length === 0) return null;

  return (
    <div
      className="fixed inset-0 pointer-events-none z-10 overflow-hidden"
      aria-hidden="true"
      style={{ pointerEvents: 'none' }}
    >
      {flakes.map(flake => (
        <div
          key={flake.id}
          className="fixed"
          style={{
            left: `${flake.x}%`,
            top: `${flake.y}%`,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDelay: `${flake.delay}s`,
            transform: `rotate(${flake.id * 15}deg)`,
          }}
        >
          <Snowflake className="w-full h-full text-white" />
        </div>
      ))}
    </div>
  );
}