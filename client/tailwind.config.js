/** @type {import('tailwindcss').Config} */

// YM Automation brand: black #000000, yellow #FFBB00, white #FFFFFF, blue #121DE9.
// The app's existing accent (emerald, amber, red), info (sky, blue) and neutral (slate) classes
// are remapped here so no component needs to change.
const yellow = {
  50: '#FFF8E5',
  100: '#FFF0C2',
  200: '#FFE38A',
  300: '#FFD452',
  400: '#FFC61F',
  500: '#FFBB00',
  600: '#FFBB00',
  700: '#E6A800',
  800: '#8A6100',
  900: '#3D2B00',
  950: '#1F1600',
};

// Tints and shades of brand blue #121DE9
const navy = {
  50: '#E7E8FD',
  100: '#D0D2FB',
  200: '#A0A5F6',
  300: '#7177F2',
  400: '#414AED',
  500: '#121DE9',
  600: '#121DE9',
  700: '#0F19C6',
  800: '#0C1397',
  900: '#070C5D',
  950: '#04062F',
};

const neutral = {
  50: '#FAFAFA',
  100: '#F2F2F2',
  200: '#E5E5E5',
  300: '#D4D4D4',
  400: '#A3A3A3',
  500: '#737373',
  600: '#525252',
  700: '#404040',
  800: '#262626',
  900: '#111111',
  950: '#000000',
};

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        emerald: yellow,
        amber: yellow,
        red: yellow,
        slate: neutral,
        sky: navy,
        blue: navy,
      },
      // Minimal look for every screen: no heavy bold, soft shadows, same corners
      fontWeight: {
        bold: '600',
        extrabold: '600',
      },
      boxShadow: {
        md: '0 1px 3px rgb(0 0 0 / 0.06)',
        lg: '0 4px 12px rgb(0 0 0 / 0.08)',
        xl: '0 8px 24px rgb(0 0 0 / 0.10)',
        '2xl': '0 12px 32px rgb(0 0 0 / 0.12)',
      },
      borderRadius: {
        '2xl': '0.75rem',
        '3xl': '0.75rem',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
