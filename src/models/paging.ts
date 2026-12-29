import type { TagDisplayDto } from './tagDisplay';

export type CollectionPage<T> = {
  tagDisplay?: TagDisplayDto[] | null;
  items: T[];
  nextCursor: string | null;
  collectionVersion: string;
  isAnchoredWindow?: boolean;
  totalCount?: number | null;
  counts?: { activeCount: number; archivedCount: number } | null;
  itemCounts?: { openCount: number; completedCount: number; dueTodayCount: number | null } | null;
  stepCounts?: { completedCount: number } | null;
  boardColumnCounts?: { matchedTaskCount: number } | null;
};

export type DiscoveryPageFilters = {
  query: string;
  archive: 'active' | 'archived' | 'all';
};
