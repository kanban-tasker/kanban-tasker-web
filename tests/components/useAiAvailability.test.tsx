import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useAiAvailability } from '../../src/features/assistant/useAiAvailability';
import { unavailableAiRegion, type AiAvailability } from '../../src/models/aiAvailability';
import { apiDouble, deferred } from '../support/transport';

const allowed: AiAvailability = { available: true, reason: null, policyVersion: 'test' };

it.each(['owner change', 'unmount', 'newer check'] as const)(
  'does not return an old approval after %s', async change => {
    const pending = deferred<AiAvailability>();
    const getAiAvailability = vi.fn().mockResolvedValue(allowed);
    const api = apiDouble({ getAiAvailability });
    const { result, rerender, unmount } = renderHook(
      ({ client }) => useAiAvailability(client), { initialProps: { client: api } },
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    getAiAvailability.mockReturnValueOnce(pending.promise);
    let check!: Promise<AiAvailability>;
    act(() => { check = result.current.refresh(); });

    if (change === 'owner change') {
      rerender({ client: apiDouble({ getAiAvailability: async () => unavailableAiRegion }) });
    } else if (change === 'unmount') {
      unmount();
    } else {
      getAiAvailability.mockResolvedValueOnce(unavailableAiRegion);
      await act(() => result.current.refresh());
    }

    let response: AiAvailability | undefined;
    await act(async () => {
      pending.resolve(allowed);
      response = await check;
    });
    expect(response).toEqual(unavailableAiRegion);
    if (change !== 'unmount') expect(result.current.available).toBe(false);
  },
);
