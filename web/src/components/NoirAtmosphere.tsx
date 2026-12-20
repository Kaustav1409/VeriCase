import { useEffect, useRef } from 'react';

interface NoirAtmosphereProps {
  intense?: boolean;
}

/**
 * Cinematic blurred-shadow noir atmosphere:
 * - Shadowed blurry prowling suspect silhouette & sweeping metallic blade glint in the deep background
 * - Subtle cracked-glass fracture vectors with crimson bleed
 * - Smooth 60fps pointer-tracking flashlight glow (CSS variables only, zero re-renders)
 */
export function NoirAtmosphere({ intense = false }: NoirAtmosphereProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let raf = 0;
    const onMove = (e: MouseEvent) => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        el.style.setProperty('--cursor-x', `${e.clientX}px`);
        el.style.setProperty('--cursor-y', `${e.clientY}px`);
      });
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* Interactive pointer-tracking crimson spotlight */}
      <div
        className="absolute inset-0 transition-opacity duration-300"
        style={{
          background:
            'radial-gradient(520px circle at var(--cursor-x, 50%) var(--cursor-y, 28%), rgba(255, 42, 75, 0.11), transparent 64%)',
        }}
      />

      {/* Shadowed blurry suspicious silhouette prowling in the deep background */}
      <div
        className={`absolute inset-y-0 left-[-10%] right-[-10%] flex items-center justify-center ${
          intense ? 'opacity-65' : 'opacity-25'
        }`}
      >
        <div className="relative h-[540px] w-[620px] animate-shadow-prowl blur-[9px]">
          <svg
            viewBox="0 0 600 540"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Dark hooded/trench silhouette */}
            <defs>
              <radialGradient id="suspectAura" cx="50%" cy="40%" r="55%">
                <stop offset="0%" stopColor="#FF2A4B" stopOpacity="0.32" />
                <stop offset="60%" stopColor="#2B0810" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#070709" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="bladeEdge" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.85" />
                <stop offset="45%" stopColor="#FF2A4B" stopOpacity="0.7" />
                <stop offset="100%" stopColor="#070709" stopOpacity="0" />
              </linearGradient>
            </defs>

            <ellipse cx="300" cy="240" rx="230" ry="210" fill="url(#suspectAura)" />

            {/* Shadowy figure head & raised coat collar */}
            <path
              d="M250 155 C255 110, 345 110, 350 155 L368 195 L445 255 L478 490 L122 490 L155 255 L232 195 Z"
              fill="#050507"
              fillOpacity="0.92"
            />
            {/* Faint crimson visor/eye glint inside shadow */}
            <path
              d="M272 152 L328 152"
              stroke="#FF2A4B"
              strokeWidth="4"
              strokeLinecap="round"
              opacity="0.75"
            />
            {/* Dramatic diagonal blade / forensic scalpel silhouette & gleam */}
            <path
              d="M412 292 L542 174 L528 214 L430 308 Z"
              fill="url(#bladeEdge)"
              opacity="0.7"
            />
          </svg>
        </div>
      </div>

      {/* Cracked-glass / page-fracture forensic hairline vectors */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full opacity-35"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Top-right fracture web */}
        <path
          d="M1440 0 L1275 118 L1210 190 L1140 212 M1275 118 L1318 228 L1288 310 M1210 190 L1165 288"
          stroke="#FF2A4B"
          strokeWidth="1.1"
          strokeOpacity="0.55"
        />
        <path
          d="M1440 12 L1282 124 L1215 196"
          stroke="#F2ECE4"
          strokeWidth="0.6"
          strokeOpacity="0.28"
        />
        {/* Bottom-left fracture web */}
        <path
          d="M0 900 L165 772 L245 724 L318 742 M165 772 L138 662 L182 590 M245 724 L290 648"
          stroke="#FF2A4B"
          strokeWidth="1.1"
          strokeOpacity="0.45"
        />
      </svg>

      {/* Slow sweeping vertical forensic scanline */}
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-transparent via-crimson-500/10 to-transparent animate-vertical-scan" />

      {/* Subtle film grain */}
      <div className="film-grain absolute inset-0" />
    </div>
  );
}
