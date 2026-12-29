import type { TaskTagDto } from './kanban';

export type TagSeek = { anchorTagId?: number; beforeTagId?: number };
export type TagSelection = { collectionVersion: string; items: { name: string; selected: TaskTagDto | null }[] };
export type TagMutationAdmission = { signal: AbortSignal; current: () => boolean; ownerCurrent?: () => boolean };
