import type { Config } from "tailwindcss";

/**
 * A color that follows the current theme. The channels live in CSS variables (app/globals.css):
 * the site's light values on :root, the owner console's black-and-green values under `.theme-console`.
 */
const themed = (name: string) => `rgb(var(--c-${name}) / <alpha-value>)`;
const themedShades = (hue: string, shades: number[]) =>
  Object.fromEntries(shades.map((n) => [n, themed(`${hue}-${n}`)]));

const config: Config = {
  content: [
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts}",
  ],
  theme: {
    container: {
      center: true,
      padding: { DEFAULT: "1.25rem", sm: "1.5rem", lg: "2rem" },
      screens: { "2xl": "1280px" },
    },
    extend: {
      colors: {
        // Brand tokens (from the flyer + logo)
        // These follow the theme: the hex in each comment is the light (site) value. The owner console
        // swaps them for its black-and-green set in globals.css.
        "brand-green": themed("brand-green"), // #65C435, sampled from the logo ring; CTAs — use on ink (8.9:1) or as a fill with on-green text
        "brand-green-dark": themed("brand-green-dark"), // #327213, same hue, darker: hover states, green text on light (5.9:1 on white, 4.8:1 on gray-light)
        "on-green": themed("on-green"), // #0B0B0B, text on a solid brand-green fill
        ink: themed("ink"), // #0B0B0B, headlines, buttons, pills
        "ink-body": themed("ink-body"), // #353837, body copy — dark gray, not pure black
        "ink-muted": themed("ink-muted"), // #565A59, secondary copy (≥5.6:1 on paper and gray-light)
        "gray-panel": themed("gray-panel"), // #8E9190, dark diagonal panels
        "gray-mid": themed("gray-mid"), // #BFC1C0, mid diagonal panels
        "gray-light": themed("gray-light"), // #E8E8E8, section backgrounds
        paper: themed("paper"), // #F7F7F6, page background
        white: themed("white"), // #FFFFFF, card surfaces (and text on ink); the console's surface is near-black
        "true-white": "#FFFFFF", // never themed: text over photos, maps and scrims
        // The chosen tab / chip / checkbox: ink with white text on the site, green with dark text in the console.
        sel: themed("sel"),
        "sel-fg": themed("sel-fg"),
        // Status tints (Tailwind's own values on the site). Only the shades the console uses are themed.
        amber: themedShades("amber", [50, 100, 200, 300, 400, 500, 600, 700, 900, 950]),
        red: themedShades("red", [50, 700]),
        blue: themedShades("blue", [50, 100, 600, 700, 800, 950]),
        sky: themedShades("sky", [100, 200, 900, 950]),
        orange: themedShades("orange", [100, 950]),

        // Marketing-site palette, from the 2026 badge (assets/logo-source-2026.webp): one deep green on
        // near-white, with the badge's three small season glyphs as the only other colors.
        forest: "#0E2C1C", // wordmark + ring: headlines, buttons, rules (14.4:1 on cream)
        pine: "#1E4421", // the tree line: hovers, secondary fills (10.5:1 on cream)
        "forest-body": "#36443C", // body copy (9.8:1 on cream, 8.8:1 on sage)
        "forest-muted": "#5B6860", // secondary copy (5.6:1 on cream, 5.0:1 on sage)
        cream: "#FAFAF6", // page background: the badge's paper
        sage: "#EBEFE8", // quiet tinted sections
        maple: "#BE4C23", // fall glyph, exact; icons and large type only (4.7:1 on cream, 4.25:1 on sage)
        "maple-ink": "#A9431D", // maple for small text (5.7:1 on cream, 5.1:1 on sage)
        frost: "#4C778B", // winter glyph, exact; icons and large type only
        "frost-ink": "#3F687A", // frost for small text (5.8:1 on cream, 5.2:1 on sage)
        // The grass accent on a forest background: check marks and pins (7.7:1 on forest).
        "grass-light": "#9CC58F",

        // shadcn/ui semantic tokens, mapped onto the brand palette in globals.css
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
      },
      fontFamily: {
        display: ["var(--font-display)", "Impact", "Arial Narrow", "sans-serif"],
        // The badge's heavy geometric wordmark (EMMETT'S) and its letterspaced PROPERTY SERVICES line.
        heading: ["var(--font-heading)", "Montserrat", "system-ui", "sans-serif"],
        sans: ["var(--font-body)", "system-ui", "sans-serif"],
      },
      fontSize: {
        hero: ["clamp(2.75rem, 7vw, 5.5rem)", { lineHeight: "0.85", letterSpacing: "-0.01em" }],
        section: ["clamp(2.25rem, 5vw, 4rem)", { lineHeight: "0.85", letterSpacing: "-0.01em" }],
        lead: ["1.1875rem", { lineHeight: "1.6" }],
        // Marketing headings: the badge's heavy Montserrat caps (EMMETT'S), a touch tighter than the wordmark.
        "heading-hero": ["clamp(2.75rem, 6.2vw, 5.25rem)", { lineHeight: "0.95", letterSpacing: "-0.015em" }],
        "heading-section": ["clamp(2rem, 4.2vw, 3.5rem)", { lineHeight: "1", letterSpacing: "-0.01em" }],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      zIndex: {
        // Semantic stacking scale: content < sticky chrome < drawer < toast
        raised: "10",
        sticky: "30",
        overlay: "40",
        drawer: "50",
        toast: "60",
      },
      transitionTimingFunction: {
        "out-quart": "cubic-bezier(0.25, 1, 0.5, 1)",
        "out-expo": "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
export default config;
