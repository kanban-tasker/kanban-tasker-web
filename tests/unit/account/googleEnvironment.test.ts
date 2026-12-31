import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { googleEnvironmentErrors } from '../../../src/config/googleEnvironmentPolicy.ts';

describe('Google sign-in environment', () => {
  const stagingClientId =
    '10000-fixture.apps.googleusercontent.com';
  const productionClientId =
    '10001-fixture.apps.googleusercontent.com';

  test('allows disabled Google sign-in without deployment validation', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: false,
        clientId: '',
        deploymentEnvironment: 'production',
        apiBaseUrl: 'http://localhost:5002',
        browserOrigin: 'http://localhost:5173',
      }),
      [],
    );
  });

  test('accepts the production client and origins', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: true,
        clientId: productionClientId,
        deploymentEnvironment: 'production',
        apiBaseUrl: 'https://api.example.invalid',
        browserOrigin: 'https://cloud.example.invalid',
      }),
      [],
    );
  });

  test('accepts the staging client and origins', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: true,
        clientId: stagingClientId,
        deploymentEnvironment: 'staging',
        apiBaseUrl: 'https://api-staging.example.invalid',
        browserOrigin: 'https://staging.example.invalid',
      }),
      [],
    );
  });

  test('accepts staging identity on loopback play-local', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: true,
        clientId: stagingClientId,
        deploymentEnvironment: 'play-local',
        apiBaseUrl: 'http://localhost:5002',
        browserOrigin: 'http://localhost:5173',
      }),
      [],
    );
  });

  test('rejects a foreign play-local client', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: true,
        clientId: '10002-fixture.apps.googleusercontent.com',
        deploymentEnvironment: 'play-local',
        apiBaseUrl: 'http://localhost:5002',
        browserOrigin: 'http://localhost:5173',
      }),
      ['Google sign-in play-local mode must use the staging web client ID.'],
    );
  });

  test('rejects a non-loopback play-local API', () => {
    assert.deepEqual(
      googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
        enabled: true,
        clientId: stagingClientId,
        deploymentEnvironment: 'play-local',
        apiBaseUrl: 'https://api.example.invalid',
        browserOrigin: 'http://localhost:5173',
      }),
      ['Google sign-in play-local Kanban API must use loopback HTTP.'],
    );
  });

  test('reports all unsafe production settings', () => {
    const unsafe = googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
      enabled: true,
      clientId: 'placeholder',
      deploymentEnvironment: 'production',
      apiBaseUrl: 'http://localhost:5002',
      browserOrigin: 'https://example-test-tunnel.ngrok.dev',
    });

    assert.equal(unsafe.length, 4);
  });

  test('rejects a foreign staging client', () => {
    const crossEnvironment = googleEnvironmentErrors({
        approvedClientIds: { staging: stagingClientId, production: productionClientId },
      enabled: true,
      clientId: '10002-fixture.apps.googleusercontent.com',
      deploymentEnvironment: 'staging',
      apiBaseUrl: 'https://api-staging.example.invalid',
      browserOrigin: 'https://staging.example.invalid',
    });

    assert.deepEqual(crossEnvironment, ['Google sign-in must use the staging web client ID.']);
  });
});
