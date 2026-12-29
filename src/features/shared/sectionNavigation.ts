import type { MouseEvent } from 'react';

export function jumpToSection(event: MouseEvent<HTMLAnchorElement>, sectionId: string) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

  const section = document.getElementById(sectionId);
  if (!section) return;

  // Preserve route/query state and history while focusing the existing section.
  event.preventDefault();
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start', behavior: 'instant' });
}
