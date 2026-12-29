export interface WorkspaceBootstrapApi<TWorkspace> {
  getWorkspaces(): Promise<TWorkspace[]>;
  ensureDefaultWorkspace(): Promise<TWorkspace>;
}

type WorkspaceIdentity = { id: number; archivedAt?: string | null };
type WorkspaceWindowPage<T> = { items: T[]; totalCount?: number | null; nextCursor: string | null };

export interface WorkspaceWindowApi<T extends WorkspaceIdentity> {
  getWorkspacesPage(filters: { query: string; archive: 'active' }, cursor: null, signal: AbortSignal): Promise<WorkspaceWindowPage<T>>;
  getWorkspace(id: number, signal: AbortSignal): Promise<T>;
  ensureDefaultWorkspace(signal?: AbortSignal): Promise<T>;
  saveWorkspace(workspace: { name: string }): Promise<T>;
}

/** One discovery page plus at most two preferred-resource lookups, never hidden enumeration. */
export async function loadWorkspaceWindow<T extends WorkspaceIdentity>(api: WorkspaceWindowApi<T>,
  preferredIds: number[], signal: AbortSignal, createWhenEmpty = false): Promise<{ items: T[]; totalCount: number; selected: T | null }> {
  const read = () => api.getWorkspacesPage({ query: '', archive: 'active' }, null, signal);
  let page = await read();
  validateWorkspaceWindow(page);
  signal.throwIfAborted();
  if (createWhenEmpty && page.totalCount === 0) {
    try {
      const created = await api.ensureDefaultWorkspace(signal);
      signal.throwIfAborted();
      preferredIds = [created.id, ...preferredIds];
    } catch (createError) {
      signal.throwIfAborted();
      // Another initial provisioner may have won. Keep the original failure if no winner is visible.
      try { page = await read(); } catch { throw createError; }
      validateWorkspaceWindow(page);
      if (!page.totalCount) throw createError;
      return selectWorkspaceWindow(api, page, preferredIds, signal);
    }
    page = await read();
    validateWorkspaceWindow(page);
  }
  return selectWorkspaceWindow(api, page, preferredIds, signal);
}

async function selectWorkspaceWindow<T extends WorkspaceIdentity>(api: WorkspaceWindowApi<T>, page: WorkspaceWindowPage<T>,
  preferredIds: number[], signal: AbortSignal): Promise<{ items: T[]; totalCount: number; selected: T | null }> {
  signal.throwIfAborted();
  const items = [...page.items];
  for (const id of [...new Set(preferredIds)].filter(id => Number.isSafeInteger(id) && id > 0).slice(0, 2)) {
    let selected = items.find(item => item.id === id);
    if (!selected) {
      try { selected = await api.getWorkspace(id, signal); }
      catch (error) { if ((error as { status?: number })?.status === 404) continue; throw error; }
      signal.throwIfAborted();
      if (selected.id !== id) throw new Error('Workspace lookup returned an unexpected target.');
      if (selected.archivedAt) continue;
      items.push(selected);
    }
    return { items, totalCount: page.totalCount!, selected };
  }
  return { items, totalCount: page.totalCount!, selected: items[0] ?? null };
}

function validateWorkspaceWindow<T>(page: WorkspaceWindowPage<T>): void {
  if (!Array.isArray(page.items) || !Number.isSafeInteger(page.totalCount) || page.totalCount! < page.items.length
    || (page.totalCount === 0 && page.nextCursor !== null) || (page.totalCount! > 0 && page.items.length === 0))
    throw new Error('Workspace discovery returned an incomplete initial window.');
}

export async function loadOrCreateInitialWorkspaces<TWorkspace>(
  api: WorkspaceBootstrapApi<TWorkspace>,
): Promise<TWorkspace[]> {
  const existing = await api.getWorkspaces();
  if (existing.length > 0) {
    return existing;
  }

  try {
    return [await api.ensureDefaultWorkspace()];
  } catch (createError) {
    try {
      const concurrentlyCreated = await api.getWorkspaces();
      if (concurrentlyCreated.length > 0) {
        return concurrentlyCreated;
      }
    } catch {
      // Preserve the authoritative create failure when recovery cannot establish a winner.
    }

    throw createError;
  }
}
