import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './popup.html',
    './dashboard.html',
    './src/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        surface: {
          DEFAULT: '#ffffff',
          subtle: '#f8fafc',
          muted: '#f1f5f9',
          hover: '#f1f5f9',
        },
        border: {
          DEFAULT: '#e2e8f0',
          subtle: '#eef2f6',
          strong: '#cbd5e1',
        },
        ink: {
          primary: '#0f172a',
          secondary: '#475569',
          muted: '#64748b',
          subtle: '#94a3b8',
        },
        accent: {
          DEFAULT: '#2563eb',
          hover: '#1d4ed8',
          soft: '#eff6ff',
          border: '#bfdbfe',
          text: '#1e40af',
        },
      },
      boxShadow: {
        xs: '0 1px 2px 0 rgba(15, 23, 42, 0.04)',
        sm: '0 1px 3px 0 rgba(15, 23, 42, 0.06), 0 1px 2px -1px rgba(15, 23, 42, 0.04)',
      },
    },
  },
  plugins: [],
};

export default config;
