import baseConfig from "../../packages/config/tailwind.config";
import type { Config } from "tailwindcss";

const config: Config = {
  ...baseConfig,
  content: [
    "./src/**/*.{ts,tsx}",
    "../../packages/ui/src/**/*.{ts,tsx}",
  ],
  theme: {
    ...baseConfig.theme,
    extend: {
      ...baseConfig.theme?.extend,
      // Named tokens replace ambiguous arbitrary values: `duration-[800ms]` and
      // `ease-[cubic-bezier(0.16,1,0.3,1)]` made Tailwind warn it could not tell whether
      // the arbitrary value was a duration/easing or something else.
      transitionDuration: {
        800: "800ms",
      },
      transitionTimingFunction: {
        "out-expo": "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
};

export default config;
