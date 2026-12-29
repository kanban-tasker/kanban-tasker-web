import { Button } from '@mui/material';
import { ArrowUpRight, ChevronRight, Columns3, Layers3 } from 'lucide-react';
import { jumpToSection } from '../features/shared/sectionNavigation';
import './TaskEditorPresentation.css';

type TaskEditorSectionLinksProps = {
  sectionId: string;
  showCopyToList: boolean;
};

export function TaskEditorSectionLinks({ sectionId, showCopyToList }: TaskEditorSectionLinksProps) {
  return (
    <nav className="task-section-nav" aria-label="Task sections">
      {[
        ['details', 'Details'], ['schedule', 'Schedule'], ['description', 'Description & tags'],
        ['steps', 'Steps'], ['attachments', 'Attachments'],
        ...(showCopyToList ? [['copy', 'Copy to list']] : []),
        ['activity', 'Activity'],
      ].map(([key, label]) => (
        <a key={key} href={`#${sectionId}-${key}`} onClick={(event) => jumpToSection(event, `${sectionId}-${key}`)}>
          {label}
        </a>
      ))}
    </nav>
  );
}

type TaskEditorContextProps = {
  boardName?: string;
  workspaceName?: string;
  onOpenWorkspace?: () => void;
};

export function TaskEditorContext({ boardName, workspaceName, onOpenWorkspace }: TaskEditorContextProps) {
  return (
    <div className="task-editor-path">
      {workspaceName && <>
        <Layers3 aria-hidden="true" size={15} />
        <span title={workspaceName}><span className="task-editor-sr-label">Workspace </span>{workspaceName}</span>
        <ChevronRight aria-hidden="true" size={14} />
      </>}
      {!workspaceName && <Columns3 aria-hidden="true" size={15} />}
      <span title={boardName}>
        {boardName ? <><span className="task-editor-sr-label">Board </span>{boardName}</> : 'Select a board and column'}
      </span>
      {onOpenWorkspace && (
        <Button aria-label="Open workspace" title="Open workspace" onClick={onOpenWorkspace} size="small">
          <span>Open workspace</span><ArrowUpRight aria-hidden="true" size={17} />
        </Button>
      )}
    </div>
  );
}
