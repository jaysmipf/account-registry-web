// How the website looks and how amounts read: the app's Settings › Style choices (AppStyle).
// They're kept in this browser, and shared with the app by settingsync.js. styles.css does the drawing, from the attributes set on
// the page here; index.html sets the first two early so the page doesn't flash on opening.

import { amountStyle } from "./ui.js";

export const appearances = [["system", "Automatic"], ["light", "Light"], ["dark", "Dark"]];
export const accents = [["forest", "Forest"], ["teal", "Teal"], ["blue", "Blue"], ["purple", "Purple"], ["graphite", "Graphite"]];
export const cardTints = [["off", "Off"], ["subtle", "Subtle"], ["bold", "Bold"]];
export const negativeStyles = [["red", "Red  -$1,234.56"], ["redParentheses", "Red in Parentheses  ($1,234.56)"], ["plain", "Plain  -$1,234.56"]];

/// Gradients and a subtle tint are on to begin with, the way the website has always looked.
export const styleDefaults = {
  appearance: "system", accent: "forest", gradients: true, cardTint: "subtle", compactRows: false,
  negativeStyle: "red", showsCents: true, hidesBalances: false,
};

/// Uses the saved choices. `isRevealed` shows amounts for now despite Hide Balances.
export function applyStyle(prefs, isRevealed = false) {
  const isDark = prefs.appearance === "dark" || (prefs.appearance !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  Object.assign(document.documentElement.dataset, {
    scheme: isDark ? "dark" : "light", accent: prefs.accent, gradients: prefs.gradients ? "on" : "off",
    cardTint: prefs.cardTint, rows: prefs.compactRows ? "compact" : "regular", negative: prefs.negativeStyle === "plain" ? "plain" : "red",
  });
  amountStyle.showsCents = prefs.showsCents;
  amountStyle.usesParentheses = prefs.negativeStyle === "redParentheses";
  amountStyle.isHidden = prefs.hidesBalances && !isRevealed;
}
