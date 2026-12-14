import { useState, useEffect, useRef } from 'react';
import { Sparkles, Snowflake, TreePine, Star, Music, Zap, User } from 'lucide-react';

interface ChristmasIntroProps {
  onComplete: () => void;
  memberNames?: string[];
  duration?: number;
}

interface FallingName {
  id: number;
  name: string;
  x: number;
  y: number;
  speed: number;
  sway: number;
  delay: number;
  rotation: number;
  fontSize: number;
  opacity: number;
  color: string;
  fallen: boolean;
}

export function ChristmasIntro({ onComplete, memberNames = [], duration = 4000 }: ChristmasIntroProps) {
  const [phase, setPhase] = useState<'loading' | 'reveal' | 'idle'>(() => 'loading');
  const [snowflakes, setSnowflakes] = useState<Array<{ id: number; x: number; y: number; size: number; speed: number; delay: number }>>(() => []);
  const [particles, setParticles] = useState<Array<{ id: number; x: number; y: number; vx: number; vy: number; life: number; color: string }>>(() => []);
  const [fallingNames, setFallingNames] = useState<FallingName[]>([]);
  const animationRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const onCompleteRef = useRef(onComplete);
  const completedRef = useRef(false);
  const initializedNamesRef = useRef(false);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const finishIntro = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    setPhase('idle');
    onCompleteRef.current();
  };

  // Generar copos de nieve
  useEffect(() => {
    const flakes = Array.from({ length: 30 }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      y: Math.random() * 100 - 20,
      size: Math.random() * 8 + 4,
      speed: Math.random() * 0.3 + 0.15,
      delay: Math.random() * 3,
    }));
    setSnowflakes(flakes);
  }, []);

  // Generar nombres que caen - una sola vez, caen en max 10s
  useEffect(() => {
    if (initializedNamesRef.current || memberNames.length === 0) return;
    initializedNamesRef.current = true;

    const colors = ['#fbbf24', '#f87171', '#60a5fa', '#a78bfa', '#34d399', '#fb923c', '#fff'];
    const names = memberNames.map((name, i) => ({
      id: i,
      name,
      x: Math.random() * 70 + 15, // 15-85%
      y: -20 - Math.random() * 30, // Start above screen (-20 to -50)
      // Velocidad 0.2-0.35: recorre ~120vh en 5-10s (60fps = 60 frames/s)
      // 120 / 0.2 = 600 frames = 10s | 120 / 0.35 = 343 frames = 5.7s
      speed: Math.random() * 0.15 + 0.2, // 0.2-0.35 (max 10s caída)
      sway: (Math.random() - 0.5) * 0.5,
      delay: Math.random() * 2, // Escalonado 0-2s
      rotation: (Math.random() - 0.5) * 30, // -15 a 15 deg
      fontSize: Math.random() * 6 + 14, // 14-20px
      opacity: 1,
      color: colors[i % colors.length],
      fallen: false,
    }));
    setFallingNames(names);
  }, [memberNames]);

  // Animación de partículas mágicas + nombres que caen
  useEffect(() => {
    const animate = () => {
      const now = Date.now();
      const elapsed = now - startTimeRef.current;

      setParticles(prev => {
        const newParticles = [...prev];

        // Añadir nuevas partículas durante la fase reveal
        if (phase === 'reveal' && elapsed < 3000 && Math.random() < 0.15) {
          const colors = ['#fbbf24', '#f87171', '#60a5fa', '#a78bfa', '#34d399', '#fb923c'];
          for (let i = 0; i < 3; i++) {
            newParticles.push({
              id: Date.now() + i,
              x: 50 + (Math.random() - 0.5) * 60,
              y: 50 + (Math.random() - 0.5) * 40,
              vx: (Math.random() - 0.5) * 2,
              vy: (Math.random() - 0.5) * 2 - 0.5,
              life: 1,
              color: colors[Math.floor(Math.random() * colors.length)],
            });
          }
        }

        return newParticles
          .map(p => ({
            ...p,
            x: p.x + p.vx,
            y: p.y + p.vy,
            vy: p.vy + 0.02,
            life: p.life - 0.015,
          }))
          .filter(p => p.life > 0 && p.x > -10 && p.x < 110 && p.y > -10 && p.y < 110);
      });

      // Animar nombres que caen - caen una vez, sin bucle
      setFallingNames(prev => prev.map(name => {
        const newY = name.y + name.speed;
        const newX = name.x + Math.sin((now + name.id * 1000) / 1000) * name.sway * 0.02;

        // Si ya pasó la pantalla, lo mantenemos fuera (no rebota ni se repite)
        if (newY > 115) {
          return { ...name, y: newY };
        }

        return {
          ...name,
          y: newY,
          x: newX,
          rotation: name.rotation + Math.sin(now / 2000) * 0.5
        };
      }));

      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationRef.current!);
  }, [phase]);

  // Iniciar fase reveal y controlar finalización - duración fija de 8 segundos total
  useEffect(() => {
    let innerTimer: ReturnType<typeof setTimeout> | undefined;
    const timer1 = setTimeout(() => {
      setPhase('reveal');
    }, 800);

    // Completar a los 8 segundos exactos (800ms loading + 7100ms reveal)
    const timer2 = setTimeout(() => {
      innerTimer = setTimeout(() => finishIntro(), 100);
    }, 7900);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
      if (innerTimer) clearTimeout(innerTimer);
    };
  }, []);

  const messages = [
    '🎄 Preparando la peña para Navidad...',
    '✨ Cargando sorteos de la suerte...',
    '🎁 Repartiendo ilusión entre socios...',
    '⭐ ¡Felices fiestas de la peña!',
  ];
  const msgIndex = Math.min(Math.floor((Date.now() - startTimeRef.current) / 800), messages.length - 1);

  // Inyectar estilos globales una vez
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = `
      @keyframes snow-fall {
        0% { transform: translateY(-20px) rotate(0deg); opacity: 1; }
        100% { transform: translateY(120vh) rotate(360deg); opacity: 0; }
      }
      @keyframes fade-in-up {
        0% { opacity: 0; transform: translateY(20px); }
        100% { opacity: 1; transform: translateY(0); }
      }
      .animate-fade-in-up { animation: fade-in-up 0.6s ease-out forwards; }
      @keyframes bounce-gentle {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-8px); }
      }
      .animate-bounce-gentle { animation: bounce-gentle 2s ease-in-out infinite; }
      @keyframes pulse-gentle {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.6; }
      }
      .animate-pulse-gentle { animation: pulse-gentle 2s ease-in-out infinite; }
    `;
    document.head.appendChild(style);
    return () => { document.head.removeChild(style); };
  }, []);

  if (phase === 'loading') {
    return (
      <div className="fixed inset-0 z-[70] bg-slate-950 flex items-center justify-center overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-emerald-950/30 via-slate-950 to-amber-950/30" />

        {/* Copos de nieve iniciales */}
        {snowflakes.map(flake => (
          <div
            key={flake.id}
            className="fixed pointer-events-none text-white/60"
            style={{
              left: `${flake.x}%`,
              top: `${flake.y}%`,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              animation: `snow-fall ${10 / flake.speed}s linear infinite`,
              animationDelay: `${flake.delay}s`,
            }}
          >
            <Snowflake className="w-full h-full" />
          </div>
        ))}

        <div className="relative z-10 text-center space-y-6">
          <div className="relative">
            <div className="w-32 h-32 mx-auto rounded-2xl bg-gradient-to-br from-amber-400/20 to-emerald-400/20 border-2 border-amber-400/30 flex items-center justify-center animate-pulse">
              <TreePine className="w-16 h-16 text-emerald-400" />
            </div>
            <div className="absolute -inset-2 rounded-2xl border border-amber-400/20 animate-ping opacity-50" />
          </div>

          <h1 className="text-3xl sm:text-4xl font-extrabold bg-gradient-to-r from-amber-300 via-white to-emerald-300 bg-clip-text text-transparent">
            Primitiva Temes vs Parkinson
          </h1>
          <p className="text-lg text-slate-300 font-medium">{messages[msgIndex]}</p>

          <div className="flex items-center justify-center gap-2 mt-4">
            {[1,2,3,4].map(i => (
              <div
                key={i}
                className="w-2 h-2 rounded-full bg-slate-700 transition-all duration-500"
                style={{
                  backgroundColor: i <= msgIndex + 1 ? '#fbbf24' : '#374151',
                  transform: i <= msgIndex + 1 ? 'scale(1.3)' : 'scale(1)',
                  boxShadow: i <= msgIndex + 1 ? '0 0 10px #fbbf24' : 'none',
                }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950 flex items-center justify-center overflow-hidden pointer-events-none">
      <div className="absolute inset-0 bg-gradient-to-br from-emerald-950/30 via-slate-950 to-amber-950/30" />

      {/* Copos de nieve continuos */}
      {snowflakes.map(flake => (
        <div
          key={flake.id}
          className="fixed pointer-events-none text-white/40"
          style={{
            left: `${flake.x}%`,
            top: `${flake.y}%`,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            animation: `snow-fall ${10 / flake.speed}s linear infinite`,
            animationDelay: `${flake.delay}s`,
          }}
        >
          <Snowflake className="w-full h-full" />
        </div>
      ))}

      {/* Nombres que caen */}
      {fallingNames.map(name => (
        <div
          key={name.id}
          className="fixed pointer-events-none select-none"
          style={{
            left: `${name.x}%`,
            top: `${name.y}%`,
            fontSize: `${name.fontSize}px`,
            fontWeight: '700',
            color: name.color,
            opacity: name.opacity,
            transform: `rotate(${name.rotation}deg)`,
            textShadow: '0 2px 8px rgba(0,0,0,0.4), 0 0 10px currentColor',
            whiteSpace: 'nowrap',
            zIndex: 20,
            transition: 'opacity 0.3s',
          }}
        >
          {name.name}
        </div>
      ))}

      {/* Partículas mágicas */}
      {particles.map(p => (
        <div
          key={p.id}
          className="fixed pointer-events-none rounded-full"
          style={{
            left: `${p.x}%`,
            top: `${p.y}%`,
            width: '8px',
            height: '8px',
            background: p.color,
            opacity: p.life,
            transform: `scale(${p.life})`,
            boxShadow: `0 0 ${10 * p.life}px ${p.color}`,
            filter: 'blur(1px)',
          }}
        />
      ))}

      <div className="relative z-10 text-center space-y-4 animate-fade-in-up">
        <div className="relative">
          <div className="w-28 h-28 mx-auto rounded-2xl bg-gradient-to-br from-amber-400/20 to-emerald-400/20 border-2 border-amber-400/40 flex items-center justify-center shadow-[0_0_40px_rgba(251,191,36,0.3)]">
            <TreePine className="w-14 h-14 text-emerald-400 animate-bounce-gentle" />
          </div>
          <div className="absolute -inset-3 rounded-2xl border border-amber-400/30 animate-pulse" />
        </div>

        <h1 className="text-3xl sm:text-4xl font-extrabold bg-gradient-to-r from-amber-300 via-white to-emerald-300 bg-clip-text text-transparent">
          Primitiva Temes vs Parkinson
        </h1>
        <p className="text-lg text-slate-300 font-medium animate-pulse-gentle">¡Felices fiestas de la peña! 🎄</p>
        <p className="text-sm text-slate-500">Sorteos, cuotas y reparto navideño listos</p>
        <div className="pt-2 pointer-events-auto">
          <button
            type="button"
            onClick={finishIntro}
            className="px-4 py-1.5 text-xs font-semibold text-amber-200/90 hover:text-white bg-slate-900/80 hover:bg-slate-800 border border-amber-400/30 rounded-xl transition-colors"
          >
            Entrar ahora ›
          </button>
        </div>
      </div>
    </div>
  );
}