import type { KanbanApi } from '../../src/services/kanbanApi';

type FixtureResult<T> = T extends readonly (infer Item)[]
  ? FixtureResult<Item>[]
  : T extends object
    ? { [Key in keyof T]?: FixtureResult<T[Key]> }
    : T;

type Stub<T> = T extends (...args: infer Args) => Promise<infer Result>
  ? (...args: Args) => Promise<FixtureResult<Result>>
  : T;

type ApiMethods = { [Key in keyof KanbanApi]?: Stub<KanbanApi[Key]> };

export type TestApi = KanbanApi & { [Key in keyof KanbanApi]: KanbanApi[Key] };

/** Synthetic responses may deliberately omit fields to exercise client validation.
 * Parameters still use the real API contract; unexpected calls fail loudly. */
export function apiDouble<T extends ApiMethods>(methods: T): TestApi {
  return new Proxy(methods as unknown as TestApi, {
    get(target, property, receiver) {
      if (
        typeof property === 'symbol' ||
        property === '$$typeof' ||
        property === 'then' ||
        property === 'toJSON'
      )
        return undefined;

      if (!(property in target)) throw new Error(`Unexpected test API access: ${String(property)}`);

      return Reflect.get(target, property, receiver);
    },
  });
}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });

  return { promise, resolve, reject };
}

/** Deliberately malformed wire data belongs at the test transport boundary. */
export function wireValue<T>(value: unknown): T {
  return value as T;
}

/** Inspect only the public error fields exercised by synthetic failures. */
export function failure(error: unknown): {
  status?: number;
  code?: string;
  name?: string;
  message?: string;
  retryAfterMs?: number;
} {
  if (error === null || typeof error !== 'object')
    throw new Error('Expected a structured test failure');

  return error;
}
