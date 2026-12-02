import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Deep black surfaces (sidebar, auth backdrop, dark cards).
        navy: {
          900: "#080808",
          800: "#101010",
          700: "#1a1710",
        },
        // Official VIP Motors metallic gold ramp.
        brand: {
          50: "#faf6ec",
          100: "#f2e7cd",
          200: "#e6d3a8",
          300: "#d8bf8d",
          400: "#c9a65a",
          500: "#b28f45",
          600: "#8d6a2c",
          700: "#6f5220",
        },
        // Warm-white workspace, replacing the cool slate-50 surface.
        slate: {
          50: "#f5f3ee",
        },
        paper: "#f5f3ee",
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
        card: "0 1px 2px rgba(24, 20, 12, 0.06), 0 1px 3px rgba(24, 20, 12, 0.08)",
      },
    },
  },
  plugins: [],
};

export default config;
