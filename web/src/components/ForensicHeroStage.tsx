import { FileCode2, FileText, Fingerprint, ShieldCheck } from 'lucide-react';

/**
 * Pure Crime-Scene / Evidence Thriller Centerpiece (Zero Person, Zero Raster Box):
 * - Floating translucent forensic evidence dossiers in 3D perspective
 * - Glowing crimson red-string clue connections & push-pin nodes
 * - Continuous crimson laser scanline sweeping across evidence
 * - Cracked / shattered glass fracture lines with specular crimson highlights
 * - Responds to parent --hx / --hy mouse parallax
 */
export function ForensicHeroStage() {
  return (
    <div
      aria-hidden="true"
      className="relative mx-auto h-[290px] w-full max-w-[390px] select-none sm:h-[330px] sm:max-w-[430px]"
    >
      {/* Volumetric crimson glow core */}
      <div className="pointer-events-none absolute inset-6 rounded-full bg-crimson-500/18 blur-[64px]" />

      {/* Deep shattered-glass fracture frame */}
      <svg
        viewBox="0 0 420 330"
        className="pointer-events-none absolute inset-0 h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="crackGlow" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.65" />
            <stop offset="35%" stopColor="#FF2A4B" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#FF2A4B" stopOpacity="0.1" />
          </linearGradient>
          <linearGradient id="threadGlow" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FF2A4B" stopOpacity="0.3" />
            <stop offset="50%" stopColor="#FF2A4B" stopOpacity="1" />
            <stop offset="100%" stopColor="#E2A856" stopOpacity="0.7" />
          </linearGradient>
        </defs>

        {/* Shattered glass impact fractures */}
        <path
          d="M210 158 L42 36 M210 158 L382 48 M210 158 L398 242 M210 158 L72 296 M210 158 L188 18 M210 158 L258 314"
          stroke="url(#crackGlow)"
          strokeWidth="1.15"
          opacity="0.62"
        />
        <path
          d="M128 98 L168 62 M296 102 L338 134 M142 226 L186 262 M288 202 L248 258"
          stroke="#F2ECE4"
          strokeWidth="0.75"
          opacity="0.32"
        />

        {/* Red-string clue connections linking the 3 floating evidence dossiers */}
        <path
          d="M104 88 Q208 42 314 102"
          stroke="url(#threadGlow)"
          strokeWidth="1.8"
          strokeDasharray="5 4"
        />
        <path
          d="M104 88 Q145 190 218 244"
          stroke="#FF2A4B"
          strokeWidth="1.6"
          opacity="0.85"
        />
        <path
          d="M314 102 Q294 190 218 244"
          stroke="#E2A856"
          strokeWidth="1.5"
          strokeDasharray="4 4"
          opacity="0.8"
        />

        {/* Glowing forensic push-pin nodes */}
        <circle cx="104" cy="88" r="4.5" fill="#FF2A4B" />
        <circle cx="104" cy="88" r="9" stroke="#FF2A4B" strokeOpacity="0.45" />
        <circle cx="314" cy="102" r="4.5" fill="#FF2A4B" />
        <circle cx="314" cy="102" r="9" stroke="#FF2A4B" strokeOpacity="0.45" />
        <circle cx="218" cy="244" r="4.5" fill="#E2A856" />
        <circle cx="218" cy="244" r="9" stroke="#E2A856" strokeOpacity="0.45" />
      </svg>

      {/* Parallax Layer: Floating Crime-Scene Evidence Dossiers */}
      <div
        className="relative h-full w-full"
        style={{
          transform: 'translate3d(var(--hx, 0px), var(--hy, 0px), 0)',
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Top-Left Floating Dossier: PDF Report */}
        <div className="cyber-cut-sm animate-float-slow absolute left-2 top-8 w-44 -rotate-3 border border-crimson-500/45 bg-obsidian-900/90 p-3 shadow-dossier backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-mono text-[9px] font-bold uppercase tracking-wider text-crimson-400">
              <FileText className="h-3 w-3" />
              EXHIBIT A
            </span>
            <span className="rounded bg-crimson-950 px-1.5 py-0.5 font-mono text-[8px] font-bold text-crimson-400">
              PDF
            </span>
          </div>
          <p className="mt-1.5 truncate font-mono text-[10px] font-semibold text-ivory">
            CASE DOSSIER // 01
          </p>
          <div className="mt-2 space-y-1">
            <div className="h-1.5 w-full rounded bg-ash-700/80" />
            <div className="h-1.5 w-4/5 rounded bg-clue-400/55" />
            <div className="h-1.5 w-3/5 rounded bg-ash-700/60" />
          </div>
        </div>

        {/* Top-Right Floating Dossier: Access Telemetry */}
        <div className="cyber-cut-sm absolute right-2 top-12 w-44 rotate-3 border border-clue-400/45 bg-obsidian-900/90 p-3 shadow-dossier backdrop-blur-md">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-mono text-[9px] font-bold uppercase tracking-wider text-clue-300">
              <FileCode2 className="h-3 w-3" />
              LOG STREAM
            </span>
            <span className="rounded bg-verified/15 px-1.5 py-0.5 font-mono text-[8px] font-bold text-verified">
              HYBRID FTS
            </span>
          </div>
          <p className="mt-1.5 truncate font-mono text-[10px] font-semibold text-ivory">
            ACCESS TELEMETRY // 02
          </p>
          <p className="mt-1.5 rounded bg-obsidian-950/90 px-1.5 py-1 font-mono text-[9px] text-clue-300">
            VECTOR + FTS · RRF RANKED
          </p>
        </div>

        {/* Center-Bottom Hero Evidence Card: Verified Citation Match */}
        <div className="cyber-cut absolute bottom-5 left-1/2 w-56 -translate-x-1/2 border border-crimson-500/60 bg-obsidian-950/95 p-3.5 shadow-crimson-glow backdrop-blur-xl">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono text-[9px] font-bold uppercase tracking-widest text-verified">
              <ShieldCheck className="h-3.5 w-3.5" />
              CITATION VERIFIED [1]
            </span>
            <Fingerprint className="h-4 w-4 text-crimson-500 animate-pulse-soft" />
          </div>
          <p className="mt-2 font-mono text-[10px] leading-relaxed text-ink">
            Verbatim FR-21 match locked to source offset.
          </p>
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-obsidian-800">
            <div className="h-full w-full bg-gradient-to-r from-crimson-600 via-clue-400 to-verified" />
          </div>
        </div>

        {/* Feather-edged crimson laser hairline sweeping cleanly without rectangular edges */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
          <div className="h-[2px] w-full bg-gradient-to-r from-transparent via-crimson-500/80 to-transparent shadow-[0_0_16px_rgba(255,42,75,0.65)] animate-vertical-scan" />
        </div>
      </div>
    </div>
  );
}
