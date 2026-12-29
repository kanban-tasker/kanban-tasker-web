import type { CSSProperties } from 'react';
import { tagChipStyle } from '../shared/tagColor';

/** Agenda chips retain the tag colour and select the higher-contrast solid text colour. */
export function agendaTagStyle(color?: string): CSSProperties | undefined {
  const style = tagChipStyle(color);
  if (!style) return undefined;
  const hex = String(style.backgroundColor).slice(1);
  const channels = [0, 2, 4].map(offset => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  const foreground = (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#ffffff';
  return { ...style, '--tag-fg': foreground, color: foreground } as CSSProperties;
}
