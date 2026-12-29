/** Read-only display resolution, scoped to the entity/page that supplied it. */
export interface TagDisplayDto {
  workspaceId: number;
  rawName: string;
  tagId: number | null;
  name: string;
  colorHex: string | null;
}

export function hydrateTagDisplay<T>(value: T): T {
  if (!value || typeof value !== 'object' || !('items' in value) || !('tagDisplay' in value)) {
    return value;
  }

  const page = value as { items: unknown; tagDisplay: unknown };
  if (page.tagDisplay == null) {
    return value;
  }

  if (!Array.isArray(page.items) || !Array.isArray(page.tagDisplay)) {
    throw new Error('Invalid tag display response.');
  }

  const display = page.tagDisplay as TagDisplayDto[];
  for (const entry of display) {
    if (!entry || !Number.isSafeInteger(entry.workspaceId) || entry.workspaceId <= 0
      || typeof entry.rawName !== 'string' || !entry.rawName.trim()
      || typeof entry.name !== 'string' || !entry.name.trim()
      || (entry.tagId !== null && (!Number.isSafeInteger(entry.tagId) || entry.tagId <= 0))
      || (entry.colorHex !== null && typeof entry.colorHex !== 'string')) {
      throw new Error('Invalid tag display entry.');
    }
  }

  const workspaces = new Set(display.map(entry => entry.workspaceId));
  const byWorkspace = new Map<number, Map<string, TagDisplayDto>>();
  for (const entry of display) {
    const names = byWorkspace.get(entry.workspaceId) ?? new Map<string, TagDisplayDto>();
    if (names.has(entry.rawName)) {
      throw new Error('Duplicate tag display entry.');
    }

    names.set(entry.rawName, entry);
    byWorkspace.set(entry.workspaceId, names);
  }

  page.items = page.items.map(row => {
    if (!row || typeof row !== 'object' || !('tags' in row) || typeof row.tags !== 'string') {
      return row;
    }

    const workspace = 'workspaceId' in row ? row.workspaceId : workspaces.size === 1 ? display[0]?.workspaceId : undefined;
    const names = [...new Set((row.tags as string).split(',').map(name => name.trim()).filter(Boolean))];
    const resolved = names.map(name => {
      const entry = byWorkspace.get(workspace as number)?.get(name);
      if (!entry) {
        throw new Error('The tag display response does not match its rows.');
      }

      return entry;
    });
    return { ...row, tagDisplay: resolved };
  });

  return value;
}
