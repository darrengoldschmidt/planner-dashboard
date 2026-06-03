/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx,js,jsx}'],
  darkMode: ['selector', 'body[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        surface: {
          DEFAULT: '#212121',
          raised: '#2a2a2a',
          muted: '#2f2f2f',
          border: 'rgba(255,255,255,0.08)',
          hover: '#2f2f2f',
          sidebar: '#181818',
        },
        ink: {
          DEFAULT: 'rgb(var(--c-ink) / <alpha-value>)',
          muted: 'rgb(var(--c-ink-muted) / <alpha-value>)',
          faint: 'rgb(var(--c-ink-faint) / <alpha-value>)',
        },
        accent: {
          DEFAULT: '#10a37f',
          hover: '#0e8f6e',
          soft: 'rgba(16,163,127,0.12)',
        },
        danger: '#ef4444',
        warn: '#eab308',
        ok: '#10a37f',
        info: '#60a5fa',
      },
      borderRadius: {
        sm: '0.375rem',
        DEFAULT: '0.5rem',
        md: '0.625rem',
        lg: '0.75rem',
        xl: '1rem',
        '2xl': '1.25rem',
        '3xl': '1.75rem',
      },
      fontFamily: {
        sans: [
          'Inter',
          'SF Pro Text',
          'Segoe UI',
          'system-ui',
          'sans-serif',
        ],
        mono: ['JetBrains Mono', 'Menlo', 'Consolas', 'monospace'],
      },
      // Semantic type scale. Additive — Tailwind's default sizes (text-xs, text-sm,
      // text-base, …) still work. Prefer these named tokens for new code.
      // See DESIGN.md "Typography".
      fontSize: {
        chip: ['0.72rem', { lineHeight: '1.4' }],
        label: ['0.78rem', { lineHeight: '1.4', letterSpacing: '0.02em' }],
        'body-sm': ['0.82rem', { lineHeight: '1.5' }],
        body: ['0.94rem', { lineHeight: '1.5' }],
        h3: ['1rem', { lineHeight: '1.4', letterSpacing: '-0.01em' }],
        h2: ['1.15rem', { lineHeight: '1.3', letterSpacing: '-0.01em' }],
        h1: ['1.5rem', { lineHeight: '1.25', letterSpacing: '-0.015em' }],
        display: ['1.65rem', { lineHeight: '1.2', letterSpacing: '-0.02em' }],
      },
      boxShadow: {
        card: '0 1px 2px rgba(0, 0, 0, 0.15)',
        'card-light': '0 1px 2px rgba(0, 0, 0, 0.04)',
        'card-hover': '0 6px 22px rgba(0, 0, 0, 0.35)',
        'card-hover-light': '0 6px 22px rgba(0, 0, 0, 0.08)',
        pop: '0 12px 32px rgba(0, 0, 0, 0.35)',
        'pop-light': '0 12px 32px rgba(0, 0, 0, 0.12)',
        ring: '0 0 0 2px rgba(16, 163, 127, 0.45)',
        'focus-ring': '0 0 0 2px rgba(16, 163, 127, 0.25)',
        cta: '0 10px 24px rgba(16, 163, 127, 0.32)',
      },
      transitionDuration: {
        fast: '120ms',
        base: '160ms',
        slow: '200ms',
      },
      spacing: {
        'gutter-sm': '0.5rem',
        gutter: '1rem',
        'gutter-lg': '1.5rem',
      },
    },
  },
  plugins: [],
};
