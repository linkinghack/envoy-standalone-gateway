import type {Config} from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "rgb(var(--ink) / <alpha-value>)",
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        paper: "rgb(var(--paper) / <alpha-value>)",
        line: "rgb(var(--line) / <alpha-value>)",
        signal: "rgb(var(--signal) / <alpha-value>)",
        "signal-strong": "rgb(var(--signal-strong) / <alpha-value>)",
        healthy: "rgb(var(--healthy) / <alpha-value>)",
        warning: "rgb(var(--warning) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)"
      },
      fontFamily: {
        sans: ["IBM Plex Sans Variable", "sans-serif"],
        display: ["IBM Plex Sans Variable", "sans-serif"],
        mono: ["IBM Plex Mono", "monospace"]
      },
      fontSize: {
        xs: ["0.8125rem", {lineHeight: "1.25rem"}],
        sm: ["0.9375rem", {lineHeight: "1.5rem"}],
        base: ["1rem", {lineHeight: "1.625rem"}]
      },
      boxShadow: {
        panel: "0 1px 3px rgba(15, 23, 42, .06), 0 8px 24px rgba(15, 23, 42, .04)",
        lift: "0 18px 48px rgba(15, 23, 42, .18)"
      },
      animation: {
        "signal-in": "signal-in .55s cubic-bezier(.22,1,.36,1) both"
      },
      keyframes: {
        "signal-in": {
          from: {opacity: "0", transform: "translateY(10px)"},
          to: {opacity: "1", transform: "translateY(0)"}
        }
      }
    }
  },
  plugins: []
} satisfies Config;
