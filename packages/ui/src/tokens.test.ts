import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Reads a theme block of tokens.css and returns its custom properties.
 * `tokens.css` is the single source of truth; the test parses it instead of
 * repeating the values, so the check can never drift from what ships.
 */
function readTheme(selector: string): Record<string, string> {
  const css = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
  const start = css.indexOf(`${selector} {`);
  if (start === -1) {
    throw new Error(`Theme ${selector} not found in tokens.css`);
  }
  const body = css.slice(start, css.indexOf('}', start));

  const variables: Record<string, string> = {};
  for (const match of body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) {
      variables[name] = value.trim();
    }
  }
  return variables;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG contrast ratio, from 1 (identical colors) to 21 (black on white). */
function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function resolve(theme: Record<string, string>, name: string): string {
  const value = theme[name];
  if (value === undefined) {
    throw new Error(`Token ${name} is missing from the theme`);
  }
  return value;
}

/** WCAG AA for normal text: a contrast ratio of at least 4.5. */
const TEXT_PAIRS: [foreground: string, background: string][] = [
  ['--fg', '--surface'],
  ['--fg', '--surface-sunken'],
  ['--fg', '--surface-raised'],
  ['--fg-muted', '--surface'],
  ['--fg-muted', '--surface-sunken'],
  ['--on-brand', '--brand'],
  ['--on-danger', '--danger'],
  ['--on-success', '--success'],
  ['--on-warning', '--warning'],
  ['--danger', '--surface'],
  ['--success', '--surface'],
  ['--warning', '--surface'],
  ['--danger', '--danger-surface'],
  ['--success', '--success-surface'],
  ['--warning', '--warning-surface'],
];

/** A control's boundary must stand out from what surrounds it: a ratio of at least 3. */
const BOUNDARY_PAIRS: [boundary: string, adjacent: string][] = [
  ['--border', '--surface'],
  ['--border', '--surface-raised'],
];

const THEMES = [
  [':root', 'light'],
  ["[data-theme='dark']", 'dark'],
] as const;

describe.each(THEMES)('%s theme (%s)', (selector) => {
  it('meets WCAG AA contrast for every text pair', () => {
    const theme = readTheme(selector);

    for (const [foreground, background] of TEXT_PAIRS) {
      const ratio = contrast(
        resolve(theme, foreground),
        resolve(theme, background),
      );

      expect(ratio, `${foreground} on ${background}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('keeps control boundaries visible', () => {
    const theme = readTheme(selector);

    for (const [boundary, adjacent] of BOUNDARY_PAIRS) {
      const ratio = contrast(
        resolve(theme, boundary),
        resolve(theme, adjacent),
      );

      expect(ratio, `${boundary} against ${adjacent}`).toBeGreaterThanOrEqual(
        3,
      );
    }
  });
});

it('gives the dark theme its own palette', () => {
  const light = readTheme(':root');
  const dark = readTheme("[data-theme='dark']");

  expect(resolve(dark, '--surface')).not.toBe(resolve(light, '--surface'));
  expect(resolve(dark, '--brand')).not.toBe(resolve(light, '--brand'));
});
