import { ExternalLink, FolderKanban, Plus } from 'lucide-react';
import { platformUrl } from '@/lib/platform-url';
import type { Row } from '@/lib/workspace-row';
import { ProjectWorkAction } from './project-accounts';
import { path } from './zone/shared';

type Props = {
  project: Row;
  reload: () => Promise<void>;
  preview: boolean;
  onLogTask: () => void;
};

export default function ProjectActions({ project, reload, preview, onLogTask }: Props) {
  const { id, name, work_action: action } = project;
  const url = project.work_enabled === 1 && platformUrl(project.work_url);

  return (
    <div className="project-shortcuts" role="group" aria-label={`Actions for ${name}`}>
      {action ? (
        <ProjectWorkAction projectId={id} name={name} action={action} reload={reload} preview={preview} />
      ) : url && (
        <a
          className="button primary"
          href={preview ? undefined : url}
          aria-disabled={preview || undefined}
          target="_blank"
          rel="noopener noreferrer"
          title="Open the work site in a new tab"
        >
          <ExternalLink size={16} aria-hidden="true" />
          Start Working
        </a>
      )}
      <a className="button" href={path(id)}>
        <FolderKanban size={16} aria-hidden="true" />
        Project Page
      </a>
      <button type="button" className="button" aria-haspopup="dialog" disabled={preview} onClick={onLogTask}>
        <Plus size={16} aria-hidden="true" />
        Log a Task
      </button>
    </div>
  );
}
