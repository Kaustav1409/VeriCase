/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#070709',
          900: '#0E0E12',
          850: '#131318',
          800: '#18181F',
          700: '#22222B',
        },
        ash: {
          700: '#323240',
          600: '#454558',
          500: '#64647A',
        },
        crimson: {
          950: '#2B0810',
          900: '#4A0E1B',
          800: '#781528',
          600: '#D91E3E',
          500: '#FF2A4B',
          400: '#FF7088',
        },
        clue: {
          400: '#E8B261',
          300: '#FAD89E',
          500: '#C48832',
        },
        ivory: '#FFFFFF',
        ink: '#F2F2F7',
        muted: '#B4B4C6',
        verified: '#74E8B2',
      },
      fontFamily: {
        display: ['"Chakra Petch"', 'Syne', 'Inter', 'sans-serif'],
        poster: ['Syne', '"Chakra Petch"', 'Impact', 'sans-serif'],
        sans: ['Inter', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'Consolas', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        dossier: '0 20px 50px -20px rgba(0, 0, 0, 0.92), 0 0 0 1px rgba(42, 42, 53, 0.85)',
        'crimson-glow': '0 0 32px -6px rgba(255, 42, 75, 0.55)',
        'crimson-intense': '0 0 48px -6px rgba(255, 42, 75, 0.72), inset 0 0 18px -6px rgba(255, 42, 75, 0.35)',
        'amber-glow': '0 0 28px -6px rgba(226, 168, 86, 0.45)',
      },
      keyframes: {
        scanline: {
          '0%': { transform: 'translateX(-100%)', opacity: '0' },
          '15%': { opacity: '0.95' },
          '85%': { opacity: '0.95' },
          '100%': { transform: 'translateX(100%)', opacity: '0' },
        },
        'vertical-scan': {
          '0%': { transform: 'translateY(-100%)', opacity: '0' },
          '20%': { opacity: '0.35' },
          '80%': { opacity: '0.35' },
          '100%': { transform: 'translateY(100vh)', opacity: '0' },
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'pulse-soft': {
          '0%, 100%': { opacity: '0.45' },
          '50%': { opacity: '1' },
        },
        'shadow-prowl': {
          '0%': { transform: 'translateX(-18%) translateY(4px) scale(0.98)', opacity: '0.12' },
          '35%': { transform: 'translateX(12%) translateY(-6px) scale(1.03)', opacity: '0.28' },
          '65%': { transform: 'translateX(38%) translateY(2px) scale(1.0)', opacity: '0.22' },
          '100%': { transform: 'translateX(-18%) translateY(4px) scale(0.98)', opacity: '0.12' },
        },
        'blade-glint': {
          '0%, 76%': { transform: 'translateX(-140%) skewX(-28deg)', opacity: '0' },
          '82%': { opacity: '0.9' },
          '92%': { transform: 'translateX(220%) skewX(-28deg)', opacity: '0' },
          '100%': { transform: 'translateX(220%) skewX(-28deg)', opacity: '0' },
        },
        'shatter-reveal': {
          '0%': { opacity: '0', clipPath: 'polygon(0 0, 100% 0, 100% 0, 0 12%)', filter: 'brightness(1.5)' },
          '45%': { opacity: '1', clipPath: 'polygon(0 0, 100% 0, 100% 62%, 0 82%)' },
          '100%': { opacity: '1', clipPath: 'polygon(0 0, 100% 0, 100% 100%, 0 100%)', filter: 'brightness(1)' },
        },
        'slash-strike': {
          '0%': { strokeDashoffset: '1200', opacity: '0' },
          '18%': { opacity: '1' },
          '60%': { strokeDashoffset: '0', opacity: '0.95' },
          '100%': { strokeDashoffset: '0', opacity: '0' },
        },
        'glitch-flicker': {
          '0%, 92%, 100%': { transform: 'translate(0, 0)', opacity: '1' },
          '94%': { transform: 'translate(-2px, 1px)', opacity: '0.88' },
          '96%': { transform: 'translate(2px, -1px)', opacity: '0.94' },
          '98%': { transform: 'translate(-1px, 0)', opacity: '0.9' },
        },
        'radar-spin': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        'float-slow': {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-8px)' },
        },
      },
      animation: {
        scanline: 'scanline 4.8s cubic-bezier(0.4, 0, 0.2, 1) infinite',
        'vertical-scan': 'vertical-scan 9s linear infinite',
        'fade-up': 'fade-up 340ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'pulse-soft': 'pulse-soft 2.2s ease-in-out infinite',
        'shadow-prowl': 'shadow-prowl 22s ease-in-out infinite',
        'blade-glint': 'blade-glint 6.5s cubic-bezier(0.22, 1, 0.36, 1) infinite',
        'shatter-reveal': 'shatter-reveal 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'slash-strike': 'slash-strike 720ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'glitch-flicker': 'glitch-flicker 7.5s infinite',
        'radar-spin': 'radar-spin 14s linear infinite',
        'float-slow': 'float-slow 6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
