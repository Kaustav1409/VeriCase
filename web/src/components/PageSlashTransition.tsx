import { useEffect, useState } from 'react';

interface PageSlashTransitionProps {
  transitionKey: string;
}

/**
 * Brief non-blocking cinematic razor-slash & page-fracture overlay
 * triggered on route/page transitions. Auto-clears after 650ms.
 */
export function PageSlashTransition({ transitionKey }: PageSlashTransitionProps) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    setActive(true);
    const timer = window.setTimeout(() => setActive(false), 660);
    return () => window.clearTimeout(timer);
  }, [transitionKey]);

  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {/* Diagonal glowing blade-slash across the viewport */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="slashGlow" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FF2A4B" stopOpacity="0" />
            <stop offset="45%" stopColor="#FF2A4B" stopOpacity="0.95" />
            <stop offset="52%" stopColor="#FFFFFF" stopOpacity="1" />
            <stop offset="100%" stopColor="#FF2A4B" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Primary razor cut */}
        <path
          d="M-60 760 L640 430 L1500 110"
          stroke="url(#slashGlow)"
          strokeWidth="4"
          strokeDasharray="1200"
          className="animate-slash-strike"
        />
        {/* Secondary fracture cracks branching off the cut */}
        <path
          d="M640 430 L570 535 M640 430 L745 485 M960 310 L920 220"
          stroke="#FF5C75"
          strokeWidth="1.5"
          strokeDasharray="1200"
          className="animate-slash-strike"
        />
      </svg>
    </div>
  );
}
