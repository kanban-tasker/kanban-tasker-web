import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CreditCard, Import, Megaphone, SlidersHorizontal, Trash2, UserRound } from 'lucide-react';
import { jumpToSection } from '../shared/sectionNavigation';

import { independent } from '../../config/env';

const allSections = [
  ['account-profile', 'Profile & sign-in', UserRound],
  ['account-billing', 'Billing', CreditCard],
  ['account-imports', 'Import & integrations', Import],
  ['account-preferences', 'Preferences', SlidersHorizontal],
  ['account-updates', 'Updates', Megaphone],
  ['account-deletion', 'Account deletion', Trash2],
] as const;
const available = allSections.filter(([id]) => id !== 'account-imports' || !independent);

// Keep only the link strip in motion. scrollIntoView would also move the
// vertically scrolling Account page while the user is reading a section.
function revealCurrentLink(strip: HTMLElement) {
  // Don't scroll the keyboard focus out of view when the page moves independently.
  const active = strip.querySelector<HTMLAnchorElement>('a:focus')
    ?? strip.querySelector<HTMLAnchorElement>('a[aria-current]');
  if (!active) return;
  const { left, right } = strip.getBoundingClientRect();
  const bounds = active.getBoundingClientRect();
  if (bounds.left < left) strip.scrollLeft += bounds.left - left;
  else if (bounds.right > right) strip.scrollLeft += bounds.right - right;
}

const withoutBilling = available.filter(([id]) => id !== 'account-billing');

export function AccountSectionNavigation({ showBilling = true }: { showBilling?: boolean }) {
  const sections = showBilling ? available : withoutBilling;
  const navRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<string>(sections[0][0]);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  useLayoutEffect(() => {
    if (stripRef.current) revealCurrentLink(stripRef.current);
  }, [activeSection]);

  function scrollLinks(direction: number) {
    const strip = stripRef.current;
    if (strip) strip.scrollBy({ left: direction * strip.clientWidth * 0.8 });
  }

  useEffect(() => {
    const nav = navRef.current;
    const frame = nav?.closest<HTMLElement>('.account-page-frame');
    const strip = stripRef.current;
    if (!nav || !frame || !strip) return;

    const updateArrows = () => {
      setCanScrollLeft(strip.scrollLeft > 1);
      setCanScrollRight(strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
    };
    const linkObserver = new ResizeObserver(() => {
      revealCurrentLink(strip);
      updateArrows();
    });
    linkObserver.observe(strip);
    for (const link of strip.children) linkObserver.observe(link);
    strip.addEventListener('scroll', updateArrows, { passive: true });

    const targets = sections.flatMap(([id]) => {
      const target = frame.querySelector<HTMLElement>(`#${id}`);
      return target ? [target] : [];
    });
    let animationFrame = 0;

    const updateActiveSection = () => {
      animationFrame = 0;
      const navBottom = nav.getBoundingClientRect().bottom;
      const frameBottom = frame.getBoundingClientRect().bottom;
      let current: HTMLElement | undefined = targets[0];
      for (const target of targets) {
        if (target.getBoundingClientRect().top <= navBottom + 32) current = target;
      }

      // Short final sections cannot reach the top. Honor a visible keyboard
      // jump there; otherwise identify the last section when reaching the end.
      if (frame.scrollTop + frame.clientHeight >= frame.scrollHeight - 2) {
        current = targets.find((target) => {
          const bounds = target.getBoundingClientRect();
          return target === document.activeElement && bounds.top >= navBottom && bounds.bottom <= frameBottom;
        }) ?? targets.at(-1);
      }
      if (current) setActiveSection(current.id);
    };

    const scheduleUpdate = () => {
      if (!animationFrame) animationFrame = requestAnimationFrame(updateActiveSection);
    };
    const resizeObserver = new ResizeObserver(() => {
      const topPadding = Number.parseFloat(getComputedStyle(frame).paddingTop) || 0;
      frame.style.setProperty('--account-page-top-padding', `${topPadding}px`);
      frame.style.setProperty('--account-nav-offset', `${nav.getBoundingClientRect().height}px`);
      scheduleUpdate();
    });
    for (const element of [nav, frame, ...targets]) resizeObserver.observe(element);
    frame.addEventListener('scroll', scheduleUpdate, { passive: true });
    scheduleUpdate();

    return () => {
      resizeObserver.disconnect();
      linkObserver.disconnect();
      strip.removeEventListener('scroll', updateArrows);
      frame.removeEventListener('scroll', scheduleUpdate);
      cancelAnimationFrame(animationFrame);
      frame.style.removeProperty('--account-nav-offset');
      frame.style.removeProperty('--account-page-top-padding');
    };
  }, [sections]);

  return (
    <nav className="account-section-nav" aria-label="Account sections" ref={navRef}>
      <button type="button" aria-label="Scroll sections left" aria-disabled={!canScrollLeft}
        tabIndex={canScrollLeft ? 0 : -1} onClick={() => canScrollLeft && scrollLinks(-1)}>
        <ChevronLeft aria-hidden="true" size={18} />
      </button>
      <div className="account-section-links" ref={stripRef}>
        {sections.map(([id, label, Icon]) => (
          <a
            aria-current={activeSection === id ? 'location' : undefined}
            href={`#${id}`}
            key={id}
            onClick={(event) => {
              jumpToSection(event, id);
              if (event.defaultPrevented) setActiveSection(id);
            }}
          >
            <Icon aria-hidden="true" size={16} />
            {label}
          </a>
        ))}
      </div>
      <button type="button" aria-label="Scroll sections right" aria-disabled={!canScrollRight}
        tabIndex={canScrollRight ? 0 : -1} onClick={() => canScrollRight && scrollLinks(1)}>
        <ChevronRight aria-hidden="true" size={18} />
      </button>
    </nav>
  );
}
