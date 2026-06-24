import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        coal: "#070a08",
        command: "#121715",
        steel: "#46524b",
        brass: "#f59e0b",
        signal: "#34d399",
        danger: "#ef4444"
      }
    }
  },
  plugins: []
};

export default config;
