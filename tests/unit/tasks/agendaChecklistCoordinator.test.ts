import { expect, it, vi } from 'vitest';
import { AgendaChecklistCoordinator, agendaChecklistFor } from '../../../src/features/agenda/AgendaChecklistCoordinator';
import type { AgendaTaskDto, TaskStepDto } from '../../../src/models/kanban';
import { BoundedBoardWindow } from '../../../src/features/shared/BoundedBoardWindow';
import type { CollectionPage } from '../../../src/models/paging';
import { apiDouble, deferred } from '../../support/transport';

const step = (taskId = 1, id = 1): TaskStepDto => ({ id, taskId, title: 'Original title', position: id, isComplete: false });
const page = (taskId = 1): CollectionPage<TaskStepDto> => ({ items: [step(taskId)], totalCount: 1000,
  stepCounts: { completedCount: 99 }, nextCursor: 'next', collectionVersion: 'v1' });
const settled = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };

it('adopts refreshed task-pane counts in Compact and reloads only visible Detailed previews', async () => {
  let updated = false;
  const read = vi.fn(async () => updated ? { ...page(), totalCount: 1001, stepCounts: { completedCount: 100 },
    items: [{ ...step(), title: 'Edited in task pane', isComplete: true }] } : page());
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read }));
  const summary = { id: 1, checklistCount: 1000, completedChecklistCount: 99 } as AgendaTaskDto;
  coordinator.acceptSummary(3, summary);
  const stop = coordinator.observe(3, 1, false);
  await settled();
  stop();

  updated = true;
  coordinator.acceptSummary(3, { ...summary, checklistCount: 1001, completedChecklistCount: 100 });
  expect(coordinator.snapshot(3, 1).page).toMatchObject({ totalCount: 1001, stepCounts: { completedCount: 100 } });
  expect(read).toHaveBeenCalledTimes(1);
  const reopened = coordinator.observe(3, 1, false);
  await settled();
  expect(read).toHaveBeenCalledTimes(2);
  expect(coordinator.snapshot(3, 1).page?.items[0]).toMatchObject({ title: 'Edited in task pane', isComplete: true });
  reopened();
});

it('refreshes changed task details with equal counts but ignores duplicate summaries and pending-write snapshots', async () => {
  const saved = deferred<TaskStepDto>();
  const read = vi.fn(async () => page());
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read, getOwnedStep: async () => step(), setStepCompletion: () => saved.promise }));
  const summary = { id: 1, checklistCount: 1000, completedChecklistCount: 99, updatedAt: '2026-10-30T12:00:00Z' } as AgendaTaskDto;
  coordinator.acceptSummary(3, summary);
  coordinator.observe(3, 1, false);
  await settled();
  coordinator.acceptSummary(3, { ...summary, updatedAt: '2026-10-30T12:01:00Z' });
  await settled();
  expect(read).toHaveBeenCalledTimes(2);
  coordinator.acceptSummary(3, { ...summary, updatedAt: '2026-10-30T12:01:00Z' });
  expect(read).toHaveBeenCalledTimes(2);
  const write = coordinator.toggle(3, 1, 1, true);
  coordinator.acceptSummary(3, { ...summary, checklistCount: 999 });
  expect(coordinator.snapshot(3, 1).page?.stepCounts?.completedCount).toBe(100);
  saved.resolve({ ...step(), isComplete: true });
  await write;
});

it('cancels an expanded read when only a duplicate preview remains', async () => {
  const expanded = deferred<CollectionPage<TaskStepDto>>();
  const read = vi.fn().mockResolvedValueOnce(page()).mockImplementation(() => expanded.promise);
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read }));
  const preview = coordinator.observe(3, 1, false);
  await settled();
  const stopExpanded = coordinator.observe(3, 1, true);
  await settled();
  stopExpanded();
  expect(read.mock.calls[1][3].aborted).toBe(true);
  expanded.resolve({ ...page(), items: Array.from({ length: 50 }, (_, i) => step(1, i + 1)) });
  await settled();
  expect(coordinator.snapshot(3, 1).page?.items).toHaveLength(1);
  preview();
});

it.each([false, true])('releases a collapsed expanded window after a save (duplicate preview refresh fails: %s)', async failRefresh => {
  const saved = deferred<TaskStepDto>();
  const read = vi.fn().mockResolvedValueOnce({ ...page(), items: Array.from({ length: 50 }, (_, i) => step(1, i + 1)) })
    .mockImplementation(async () => {
      if (failRefresh) throw new Error('Offline');
      return { ...page(), items: [ { ...step(), isComplete: true }, step(1, 2), step(1, 3) ],
        stepCounts: { completedCount: 100 } };
    });
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read,
    getOwnedStep: async () => step(), setStepCompletion: () => saved.promise }));
  const stopExpanded = coordinator.observe(3, 1, true);
  const preview = coordinator.observe(3, 1, false);
  await settled();
  const write = coordinator.toggle(3, 1, 1, true);
  await settled();
  stopExpanded();
  saved.resolve({ ...step(), isComplete: true });
  await write;
  expect(coordinator.snapshot(3, 1).page?.items).toHaveLength(3);
  expect(coordinator.snapshot(3, 1).page).toMatchObject({ error: failRefresh ? 'Offline' : null, stepCounts: { completedCount: 100 } });
  expect(coordinator.snapshot(3, 1).page?.items[0].isComplete).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][8]).toBe(3);
  preview();
});

it('bounds inactive detail caches even when compact rows still subscribe to counts', async () => {
  const read = vi.fn(async (taskId: number) => page(taskId));
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read }));
  const subscriptions: (() => void)[] = [];
  for (let id = 1; id <= 60; id++) {
    subscriptions.push(coordinator.subscribe(3, id, () => {}));
    const stop = coordinator.observe(3, id, false);
    await settled();
    stop();
  }

  expect(coordinator.snapshot(3, 1).page?.items).toHaveLength(0);
  expect(coordinator.snapshot(3, 1).page?.stepCounts?.completedCount).toBe(99);
  expect(coordinator.snapshot(3, 60).page?.items).toHaveLength(1);
  const stop = coordinator.observe(3, 1, false);
  await settled();

  expect(read).toHaveBeenCalledTimes(61);
  expect(coordinator.snapshot(3, 1).page?.items).toHaveLength(1);
  stop();
  subscriptions.forEach(unsubscribe => unsubscribe());
});

it('does not clear an uncertain save when an inactive reader skips reconciliation', async () => {
  const read = vi.fn(async () => page());
  const save = vi.fn(async () => { throw new Error('Connection lost after submission'); });
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read, getOwnedStep: async () => step(), setStepCompletion: save }));
  const stop = coordinator.observe(3, 1, false);
  await settled();
  await coordinator.toggle(3, 1, 1, true);
  stop();

  await coordinator.refresh(3, 1);
  await coordinator.toggle(3, 1, 1, true);

  expect(coordinator.snapshot(3, 1).uncertain).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
});

it('fences matching summary reads and projects counts without refreshing unrelated collections', async () => {
  const old = deferred<CollectionPage<AgendaTaskDto>>();
  const saved = deferred<TaskStepDto>();
  const task = { id: 1, workspaceId: 3, title: 'Summary', checklistCount: 1000, completedChecklistCount: 99 } as AgendaTaskDto;
  const summaryPage = { items: [task], totalCount: 1, nextCursor: null, collectionVersion: 'summary-v1' };
  const read = vi.fn().mockResolvedValueOnce(summaryPage).mockImplementation(() => old.promise);
  const summary = new BoundedBoardWindow<AgendaTaskDto>(read, () => null, () => {}, 300, 50);
  const unrelatedRead = vi.fn(async () => ({ ...summaryPage, items: [{ ...task, id: 2 }] }));
  const unrelated = new BoundedBoardWindow<AgendaTaskDto>(unrelatedRead, () => null, () => {}, 300, 50);
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: async () => page(),
    getOwnedStep: async () => step(), setStepCompletion: () => saved.promise }));
  const unbind = coordinator.bindAgendaWindow(summary);
  coordinator.bindAgendaWindow(unrelated);
  await summary.refresh();
  await unrelated.refresh();
  const oldRead = summary.refresh();
  const stop = coordinator.observe(3, 1, false);
  await settled();

  const write = coordinator.toggle(3, 1, 1, true);
  await settled();
  expect(read.mock.calls[1][1].aborted).toBe(true);
  stop();
  saved.resolve({ ...step(), isComplete: true });
  await write;
  old.resolve(summaryPage);
  await oldRead;

  expect(summary.snapshot().items[0].completedChecklistCount).toBe(100);
  expect(summary.snapshot().collectionVersion).toBe('summary-v1');
  expect(summary.readRevision()).toBe(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(unrelatedRead).toHaveBeenCalledTimes(1);
  unbind();
  summary.dispose();
  unrelated.dispose();
});

it('evicts the least recent inactive preview beyond fifty entries', async () => {
  const read = vi.fn(async (taskId: number) => page(taskId));
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read }));
  for (let id = 1; id <= 51; id++) {
    const unsubscribe = coordinator.subscribe(3, id, () => {});
    const stop = coordinator.observe(3, id, false);
    await settled();
    stop();
    unsubscribe();
  }
  expect(coordinator.snapshot(3, 51).page?.loaded).toBe(true);
  expect(coordinator.snapshot(3, 1).page).toBeNull();
  expect(read).toHaveBeenCalledTimes(51);
});

it('does not read for compact subscribers; deduplicates visible previews and scopes API owners', async () => {
  const read = vi.fn(async () => page());
  const api = apiDouble({ getStepPage: read });
  const coordinator = agendaChecklistFor(api);
  const off = coordinator.subscribe(3, 1, () => {});
  coordinator.snapshot(3, 1);
  expect(read).not.toHaveBeenCalled();
  const a = coordinator.observe(3, 1, false);
  const b = coordinator.observe(3, 1, false);
  await settled();
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]).toEqual([1, 3, null, expect.any(AbortSignal), undefined, true, undefined, true, 3]);
  expect(agendaChecklistFor(api)).toBe(coordinator);
  expect(agendaChecklistFor(apiDouble({ getStepPage: read }))).not.toBe(coordinator);
  a(); b(); off();
});

it('admits four reads and cancels queued invisible rows', async () => {
  const held = deferred<CollectionPage<TaskStepDto>>();
  const read = vi.fn(() => held.promise);
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: read }));
  const owners = Array.from({ length: 8 }, (_, i) => coordinator.observe(3, i + 1, false));
  expect(read).toHaveBeenCalledTimes(4);
  owners.slice(4).forEach(stop => stop());
  held.resolve(page()); await settled();
  expect(read).toHaveBeenCalledTimes(4);
  owners.slice(0, 4).forEach(stop => stop());
});

it('fences a delayed pre-write read, saves owned details once, and preserves a receipt after refresh failure', async () => {
  const old = deferred<CollectionPage<TaskStepDto>>();
  let reads = 0;
  const save = vi.fn(async (taskId: number, stepId: number, complete: boolean) => ({ ...step(taskId), id: stepId, title: "Latest title", isComplete: complete }));
  const coordinator = new AgendaChecklistCoordinator(apiDouble({
    getStepPage: async () => { if (++reads === 1) return page(); if (reads === 2) return old.promise; throw new Error('Offline'); },
    getOwnedStep: async () => ({ ...step(), title: 'Latest title' }), setStepCompletion: save,
  }));
  const stop = coordinator.observe(3, 1, false); await settled();
  const refresh = coordinator.refresh(3, 1);
  const receipt = vi.fn(); coordinator.subscribeReceipt(receipt);
  await coordinator.toggle(3, 1, 1, true);
  old.resolve(page()); await refresh;
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(1, 1, true, 3);
  expect(receipt).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot(3, 1).page).toMatchObject({ totalCount: 1000, stepCounts: { completedCount: 100 }, items: [{ isComplete: true }], error: 'Offline' });
  stop();
});

it('serializes one checklist, permits unrelated tasks, and retains a pending save through row release', async () => {
  const held = deferred<TaskStepDto>();
  const save = vi.fn((taskId: number, stepId: number, complete: boolean) => taskId === 1 ? held.promise : Promise.resolve({ ...step(taskId), id: stepId, isComplete: complete }));
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: async task => page(task),
    getOwnedStep: async task => step(task), setStepCompletion: save }));
  const stop = coordinator.observe(3, 1, false); coordinator.observe(3, 2, false); await settled();
  const pending = coordinator.toggle(3, 1, 1, true);
  await coordinator.toggle(3, 1, 1, true);
  await coordinator.toggle(3, 2, 1, true);
  stop();
  expect(save).toHaveBeenCalledTimes(2);
  held.resolve({ ...step(), isComplete: true }); await pending;
  expect(coordinator.snapshot(3, 1).page?.stepCounts?.completedCount).toBe(100);
  expect(coordinator.snapshot(3, 1).pending).toBe(false);
});

it.each([400, 401, 403, 404, 409, 422])('rolls back definite %i rejection without replaying the write', async status => {
  const save = vi.fn(async () => { throw { status }; });
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: async () => page(), getOwnedStep: async () => step(), setStepCompletion: save }));
  coordinator.observe(3, 1, false); await settled(); await coordinator.toggle(3, 1, 1, true);
  expect(coordinator.snapshot(3, 1)).toMatchObject({ pending: false, uncertain: false, page: { stepCounts: { completedCount: 99 }, items: [{ isComplete: false }] } });
  expect(save).toHaveBeenCalledTimes(1);
});

it.each([408, 500, 503, undefined])('requires explicit reconciliation for uncertain %s writes', async status => {
  let reconciled = false;
  const save = vi.fn(async () => { throw { status }; });
  const coordinator = new AgendaChecklistCoordinator(apiDouble({
    getStepPage: async () => reconciled ? { ...page(), items: [{ ...step(), isComplete: true }], stepCounts: { completedCount: 100 } } : page(),
    getOwnedStep: async () => step(), setStepCompletion: save,
  }));
  coordinator.observe(3, 1, false); await settled(); await coordinator.toggle(3, 1, 1, true);
  await coordinator.toggle(3, 1, 1, true);
  expect(save).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot(3, 1).uncertain).toBe(true);
  reconciled = true; await coordinator.refresh(3, 1);
  expect(coordinator.snapshot(3, 1)).toMatchObject({ uncertain: false, page: { stepCounts: { completedCount: 100 } } });
  expect(save).toHaveBeenCalledTimes(1);
});

it('holds the matching editor and never sends the receipt to a replacement reader', async () => {
  const held = deferred<TaskStepDto>();
  const coordinator = new AgendaChecklistCoordinator(apiDouble({ getStepPage: async () => page(), getOwnedStep: async () => step(), setStepCompletion: () => held.promise }));
  coordinator.observe(3, 1, false); await settled();
  const release = vi.fn();
  const accept = vi.fn();
  const replacement = vi.fn();
  const off = coordinator.bindChecklist(3, 1, () => release, accept);
  const save = coordinator.toggle(3, 1, 1, true);
  const refresh = vi.fn();
  const replacementRelease = vi.fn();
  const replacementHold = vi.fn(() => replacementRelease);
  off(); coordinator.bindChecklist(3, 1, replacementHold, replacement, refresh);
  expect(replacementHold).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  held.resolve({ ...step(), isComplete: true }); await save;
  expect(accept).not.toHaveBeenCalled(); expect(replacement).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledTimes(1);
  expect(replacementRelease).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('keeps the beginning preview independent while an expanded duplicate pages and saves it outside the window', async () => {
  let complete = false;
  const save = vi.fn(async (taskId: number, stepId: number, value: boolean) => { complete = value; return { ...step(taskId, stepId), isComplete: value }; });
  const coordinator = new AgendaChecklistCoordinator(apiDouble({
    getStepPage: async (_task, _workspace, cursor, _signal, anchor, _counts, before, _steps, size = 50) => {
      const start = cursor ? Number(cursor) : Math.max(0, (anchor ?? 1) - 1);
      return { items: Array.from({ length: Math.min(size, 1000 - start) }, (_, i) => ({ ...step(1, start + i + 1), isComplete: start + i === 0 && complete })),
        totalCount: 1000, stepCounts: { completedCount: Number(complete) }, collectionVersion: 'v1',
        nextCursor: start + size < 1000 ? String(start + size) : null, isAnchoredWindow: Boolean(anchor || before) };
    }, getOwnedStep: async () => step(), setStepCompletion: save,
  }));
  const preview = coordinator.observe(3, 1, false, () => ({ id: 1, offset: 0 }));
  await settled();
  let anchor = 1;
  const expanded = coordinator.observe(3, 1, true, () => ({ id: anchor, offset: 0 }));
  await settled();
  for (let i = 0; i < 8; i++) {
    anchor = coordinator.snapshot(3, 1).page!.items.at(-1)!.id;
    await coordinator.navigate(3, 1, 'more');
  }
  expect(coordinator.snapshot(3, 1).page!.items[0].id).toBeGreaterThan(1);
  expect(coordinator.snapshot(3, 1).page!.items.length).toBeLessThanOrEqual(300);
  expect(coordinator.snapshot(3, 1).preview.map(row => row.id)).toEqual([1, 2, 3]);
  await coordinator.toggle(3, 1, 1, true);
  expect(save).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot(3, 1).preview[0].isComplete).toBe(true);
  expect(coordinator.snapshot(3, 1).page!.stepCounts?.completedCount).toBe(1);
  expanded(); preview();
});
