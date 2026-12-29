import type { CSSProperties } from 'react';

export function readableTextColor(colorHex: string) {
  const hex = normalizeHex(colorHex);
  if (!hex) {
    return '#172b4d';
  }

  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.62 ? '#172b4d' : '#ffffff';
}

export function tagChipStyle(colorHex?: string): CSSProperties | undefined {
  const normalized = normalizeHex(colorHex);
  if (!normalized) {
    return undefined;
  }

  const background = `#${normalized}`;
  const foreground = readableTextColor(background);
  return {
    '--tag-bg': background,
    '--tag-border': background,
    '--tag-fg': foreground,
    backgroundColor: background,
    borderColor: background,
    color: foreground,
  } as CSSProperties;
}

function normalizeHex(colorHex?: string) {
  const value = colorHex?.trim().replace('#', '');
  return value && /^[0-9a-fA-F]{6}$/.test(value) ? value : '';
}
