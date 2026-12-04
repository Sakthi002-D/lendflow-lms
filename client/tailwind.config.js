/** @type {import('tailwindcss').Config} */

// Option B colour scheme. Brand colours only: black #000000, yellow #FFBB00, white #FFFFFF and
// navy #003F88, plus neutral greys and tints. No red, no green, no electric blue.
// The app's existing accent classes are remapped here so no component logic changes:
//   emerald     -> primary buttons (yellow solids) + success (navy tints)
//   amber / red -> warning and overdue (yellow tints; dark gold #8A6100 for text)
//   sky / blue  -> info (navy and its tints)
//   slate       -> warm neutral greys

// Warning / danger: yellow tints
const yellow = {
  50: '#FFF3CC',
  100: '#FFF3CC',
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

// Brand navy #003F88 and its tints. 900/950 are deep navy surfaces used only in dark mode.
const navy = {
  50: '#E6EDF6',
  100: '#CCD9EB',
  200: '#99B2D6',
  300: '#80A0CC',
  400: '#4D79B0',
  500: '#003F88',
  600: '#003F88',
  700: '#003F88',
  800: '#003F88',
  900: '#002B5E',
  950: '#001C3D',
};

// Primary + success: yellow solids (buttons), navy tints (success boxes, selected states)
const primary = {
  50: navy[50],
  100: navy[100],
  200: navy[100],
  300: navy[200],
  400: '#FFC61F',
  500: '#FFBB00',
  600: '#FFBB00',
  700: '#E6A800',
  800: navy[500],
  900: navy[500],
  950: navy[950],
};

// Warm neutral greys: page #F6F6F3, border #E2E2DC, secondary text #6B6B66, text #111111
const neutral = {
  50: '#F6F6F3',
  100: '#EFEFEA',
  200: '#E2E2DC',
  300: '#D0D0C9',
  400: '#A3A3A3',
  500: '#6B6B66',
  600: '#55554F',
  700: '#3D3D39',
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
        emerald: primary,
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
