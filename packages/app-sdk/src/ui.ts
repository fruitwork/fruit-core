// @fruit/app-sdk/ui — the console's design tokens, so an app's pages look like
// the console they open from. Values are HSL triplets as the console's CSS
// variables hold them (apps/web-console-next/src/styles/globals.css).

export type ThemeTokens = Readonly<Record<string, string>>;

export const lightTokens: ThemeTokens = {
  background: "0 0% 100%",
  foreground: "240 10% 4%",
  card: "0 0% 100%",
  "card-foreground": "240 10% 4%",
  popover: "0 0% 100%",
  "popover-foreground": "240 10% 4%",
  primary: "245 80% 60%",
  "primary-foreground": "0 0% 100%",
  secondary: "240 5% 96%",
  "secondary-foreground": "240 6% 10%",
  muted: "240 5% 96%",
  "muted-foreground": "240 4% 46%",
  accent: "240 5% 96%",
  "accent-foreground": "240 6% 10%",
  destructive: "0 72% 51%",
  "destructive-foreground": "0 0% 100%",
  warning: "38 92% 50%",
  "warning-foreground": "26 83% 14%",
  success: "142 71% 45%",
  "success-foreground": "0 0% 100%",
  border: "240 6% 90%",
  input: "240 6% 90%",
  ring: "245 80% 60%",
};

export const darkTokens: ThemeTokens = {
  background: "240 10% 4%",
  foreground: "0 0% 98%",
  card: "240 8% 7%",
  "card-foreground": "0 0% 98%",
  popover: "240 8% 7%",
  "popover-foreground": "0 0% 98%",
  primary: "245 90% 68%",
  "primary-foreground": "240 10% 4%",
  secondary: "240 6% 12%",
  "secondary-foreground": "0 0% 98%",
  muted: "240 6% 12%",
  "muted-foreground": "240 5% 64%",
  accent: "240 6% 14%",
  "accent-foreground": "0 0% 98%",
  destructive: "0 75% 60%",
  "destructive-foreground": "0 0% 98%",
  warning: "38 95% 60%",
  "warning-foreground": "26 83% 10%",
  success: "142 65% 55%",
  "success-foreground": "0 0% 100%",
  border: "240 6% 16%",
  input: "240 6% 16%",
  ring: "245 90% 68%",
};

export const fonts = {
  sans: '"Inter", system-ui, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, monospace',
} as const;

export const radius = "0.625rem";

function block(selector: string, tokens: ThemeTokens, extra = ""): string {
  const lines = Object.entries(tokens).map(([k, v]) => `  --${k}: ${v};`);
  return `${selector} {\n${extra}${lines.join("\n")}\n}`;
}

/** The console's CSS variables for both themes, ready for a <style> tag. */
export function themeCss(): string {
  const base = `  --font-sans: ${fonts.sans};\n  --font-mono: ${fonts.mono};\n  --radius: ${radius};\n`;
  return `${block(":root", lightTokens, base)}\n${block(".dark", darkTokens)}\n`;
}
