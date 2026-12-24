import type { Config } from "tailwindcss";

/**
 * Palette values are CSS variables (see app/globals.css). Light and dark
 * themes swap the variables, so every existing utility class follows the
 * active theme without per-page changes.
 */
const token = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        white: token("--c-white"),
        paper: token("--c-slate-50"),
        // Deep black surfaces (sidebar, auth backdrop, dark cards).
        navy: {
          900: token("--c-navy-900"),
          800: token("--c-navy-800"),
          700: token("--c-navy-700"),
        },
        // Official VIP Motors metallic gold ramp.
        brand: {
          50: token("--c-brand-50"),
          100: token("--c-brand-100"),
          200: token("--c-brand-200"),
          300: token("--c-brand-300"),
          400: token("--c-brand-400"),
          500: token("--c-brand-500"),
          600: token("--c-brand-600"),
          700: token("--c-brand-700"),
          800: token("--c-brand-800"),
          900: token("--c-brand-900"),
        },
        // Warm neutral workspace ramp.
        slate: {
          50: token("--c-slate-50"),
          100: token("--c-slate-100"),
          200: token("--c-slate-200"),
          300: token("--c-slate-300"),
          400: token("--c-slate-400"),
          500: token("--c-slate-500"),
          600: token("--c-slate-600"),
          700: token("--c-slate-700"),
          800: token("--c-slate-800"),
          900: token("--c-slate-900"),
          950: token("--c-slate-950"),
        },
        // Status ramps, tuned per theme.
        emerald: {
          50: token("--c-emerald-50"),
          100: token("--c-emerald-100"),
          200: token("--c-emerald-200"),
          500: token("--c-emerald-500"),
          600: token("--c-emerald-600"),
          700: token("--c-emerald-700"),
          800: token("--c-emerald-800"),
          900: token("--c-emerald-900"),
        },
        amber: {
          50: token("--c-amber-50"),
          100: token("--c-amber-100"),
          200: token("--c-amber-200"),
          300: token("--c-amber-300"),
          500: token("--c-amber-500"),
          600: token("--c-amber-600"),
          700: token("--c-amber-700"),
          800: token("--c-amber-800"),
          900: token("--c-amber-900"),
          950: token("--c-amber-950"),
        },
        red: {
          50: token("--c-red-50"),
          100: token("--c-red-100"),
          200: token("--c-red-200"),
          300: token("--c-red-300"),
          500: token("--c-red-500"),
          600: token("--c-red-600"),
          700: token("--c-red-700"),
          800: token("--c-red-800"),
          900: token("--c-red-900"),
        },
        sky: {
          50: token("--c-sky-50"),
          200: token("--c-sky-200"),
          700: token("--c-sky-700"),
          800: token("--c-sky-800"),
          900: token("--c-sky-900"),
        },
        orange: {
          50: token("--c-orange-50"),
          200: token("--c-orange-200"),
          500: token("--c-orange-500"),
          600: token("--c-orange-600"),
          700: token("--c-orange-700"),
          800: token("--c-orange-800"),
          900: token("--c-orange-900"),
        },
        violet: {
          50: token("--c-violet-50"),
          200: token("--c-violet-200"),
          700: token("--c-violet-700"),
          800: token("--c-violet-800"),
          900: token("--c-violet-900"),
          950: token("--c-violet-950"),
        },
        blue: {
          50: token("--c-blue-50"),
          200: token("--c-blue-200"),
          700: token("--c-blue-700"),
          800: token("--c-blue-800"),
          900: token("--c-blue-900"),
          950: token("--c-blue-950"),
        },
        rose: {
          50: token("--c-rose-50"),
          200: token("--c-rose-200"),
          700: token("--c-rose-700"),
          800: token("--c-rose-800"),
        },
      },
      fontFamily: {
        sans: [
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      boxShadow: {
        card: "var(--shadow-card)",
      },
    },
  },
  plugins: [],
};

export default config;
