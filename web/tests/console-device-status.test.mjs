import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceState, sortDevices } from '../src/console/device-status.mjs';

const now = Date.parse('2026-12-25T12:00:00Z');
const ago = (ms) => new Date(now - ms).toISOString();
const H = 3600000,
  D = 24 * H;
const device = (id, lastSeen, extra = {}) => ({ id, lastSeen: ago(lastSeen), pending: 0, held: 0, ...extra });

test('failing syncs, quiet devices with unsent work and old devices are told apart (audit C-1, C-2)', () => {
  assert.equal(deviceState(device('a', 60000), now).label, 'In use');
  assert.equal(deviceState(device('b', 2 * H), now).label, 'Idle');
  assert.deepEqual(deviceState(device('c', 2 * D, { pending: 4 }), now), {
    label: 'Quiet for 2 days',
    tone: 'warn',
    order: 2,
  });
  assert.equal(deviceState(device('d', 2 * D), now).tone, 'muted');
  assert.equal(deviceState(device('e', 9 * D), now).label, 'Not seen for 9 days');
  assert.equal(deviceState(device('f', 9 * D, { held: 1 }), now).tone, 'bad');
  assert.equal(deviceState(device('g', 60000, { syncFailures: 3 }), now).label, 'Sync failing');
  assert.equal(
    deviceState(device('h', 60000, { signOutRequestedAt: ago(H), signedOutAt: null }), now).label,
    'Sign-out requested',
  );
});

test('devices needing attention come first', () => {
  const list = [
    device('idle', 2 * H),
    device('old', 20 * D),
    device('failing', 3 * H, { syncFailures: 2 }),
    device('quiet-unsent', 3 * D, { pending: 2 }),
    device('using', 60000),
  ];
  assert.deepEqual(
    sortDevices(list, now).map((d) => d.id),
    ['failing', 'quiet-unsent', 'using', 'idle', 'old'],
  );
});
