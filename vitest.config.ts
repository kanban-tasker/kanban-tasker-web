import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    pool: 'forks',
    maxWorkers: 2,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'logic',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/unit/tasks/taskDue.test.ts', 'tests/unit/schedule/scheduleDatesTimeZone.test.ts'],
          environment: 'node',
          setupFiles: ['tests/support/logicSetup.ts'],
        },
      },
      ...['UTC', 'America/New_York', 'Asia/Tokyo', 'America/Santiago', 'Australia/Lord_Howe'].map((zone) => ({
        extends: true as const,
        test: {
          name: 'dates-' + zone.replaceAll('/', '-'),
          include: ['tests/unit/tasks/taskDue.test.ts', 'tests/unit/schedule/scheduleDatesTimeZone.test.ts'],
          env: { TZ: zone },
        },
      })),
      {
        extends: true,
        test: {
          name: 'components',
          include: ['tests/components/**/*.test.tsx'],
          environment: 'jsdom',
          setupFiles: ['tests/support/componentSetup.ts'],
        },
      },
      { extends: true, test: { name: 'operations', include: ['tests/operations/**/*.test.ts'] } },
    ],
  },
});
