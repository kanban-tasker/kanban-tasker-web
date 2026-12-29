import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Chip } from '@mui/material';
import type { TaskDto, TaskTagDto } from '../../models/kanban';
import { useVisibleTagColors } from '../tags/TagColors';
import { agendaTagStyle } from './agendaTagStyle';
import { splitTags } from '../shared/taskUtils';
import { changeAgendaLayout } from './agendaViewport';

type Props = { task: TaskDto; workspaceId: number; catalog: TaskTagDto[]; detailed: boolean };

export function AgendaTags({ task, workspaceId, catalog, detailed }: Props) {
  const measure = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const tags = splitTags(task.tags);
  const bounded = tags.slice(0, 50);
  const shown = bounded.slice(0, expanded && detailed ? 50 : capacity);
  const colors = useVisibleTagColors<HTMLSpanElement>(shown, catalog, workspaceId, task.tagDisplay);
  const signature = JSON.stringify(bounded.map(tag => colors.labelFor(tag)));
  useLayoutEffect(() => {
    const element = measure.current;
    if (!element) return;
    const update = () => {
      const tops: number[] = [];
      let count = 0;
      for (const child of Array.from(element.children) as HTMLElement[]) {
        if (!tops.includes(child.offsetTop)) tops.push(child.offsetTop);
        if (tops.length > (detailed ? 2 : 1)) break;
        count++;
      }
      setCapacity(count);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [signature, detailed]);
  if (!tags.length) return null;
  return <div className="agenda-tag-section">
    <div ref={measure} aria-hidden="true" className="agenda-tag-measure">
      {bounded.map(tag => <Chip key={tag} size="small" label={colors.labelFor(tag)} />)}
    </div>
    <div className={`agenda-task-tags${expanded && detailed ? ' is-expanded' : ''}`}>
      <span ref={colors.ref} className="agenda-tag-visible">
        {shown.map(tag => <Chip key={tag} size="small" className={`task-row-tag${colors.pendingFor(tag) ? ' tag-color-pending' : ''}`}
          aria-busy={colors.pendingFor(tag)} label={colors.labelFor(tag)} style={agendaTagStyle(colors.colorFor(tag))} />)}
      </span>
      {tags.length > shown.length && <Chip size="small" aria-label={`${tags.length - shown.length} more tags`} label={`+${tags.length - shown.length}`} />}
    </div>
    {detailed && tags.length > capacity && <Button size="small" aria-expanded={expanded}
      onClick={event => changeAgendaLayout(event.currentTarget.closest<HTMLElement>('.page-frame'),
        () => setExpanded(value => !value))}>{expanded ? 'Show fewer tags' : 'Show tags'}</Button>}
  </div>;
}
