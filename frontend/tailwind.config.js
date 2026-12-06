/** @type {import('tailwindcss').Config} */

// Colours are CSS variables (see src/index.css) so one class works in both
// themes: `bg-surface text-ink` needs no `dark:` variant.
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: token('canvas'),
        surface: { DEFAULT: token('surface'), 2: token('surface-2') },
        ink: token('ink'),
        muted: token('muted'),
        line: { DEFAULT: token('line'), strong: token('line-strong') },
        brand: { DEFAULT: token('brand'), hover: token('brand-hover'), fg: token('brand-fg') },
        wash: token('wash'),
        sidebar: {
          DEFAULT: token('sidebar'),
          ink: token('sidebar-ink'),
          muted: token('sidebar-muted'),
          accent: token('sidebar-accent'),
        },
        danger: token('danger'),
        warn: token('warn'),
        ok: token('ok'),
        // Legacy scales, remapped onto the new palette so any class that has
        // not been migrated yet still lands on brand colours.
        primary: {
          50: '#EEF2FF',
          100: '#E0E7FF',
          200: '#C3CFFE',
          300: '#9DB0FD',
          400: '#6E8BFF',
          500: '#4A6CF5',
          600: '#2F54EB',
          700: '#2443C9',
          800: '#1F37A1',
          900: '#1D317F',
          950: '#141F4D',
        },
        gray: {
          50: '#F6F7FB',
          100: '#EEF0F6',
          200: '#DCE1EA',
          300: '#C4CBD9',
          400: '#98A2B8',
          500: '#6B7590',
          600: '#566079',
          700: '#3A4560',
          800: '#131A30',
          900: '#0B1020',
          950: '#080C1A',
        },
      },
      fontFamily: {
        sans: ['"Public Sans Variable"', '"Public Sans"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        display: ['"Archivo Variable"', 'Archivo', '"Public Sans Variable"', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: {
        lg: '0.5rem',
        xl: '0.625rem',
        '2xl': '0.75rem',
      },
      maxWidth: {
        page: '80rem',
      },
    },
  },
  plugins: [],
}
