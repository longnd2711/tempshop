import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBuildTimestamp } from './buildInfo';

test('formatBuildTimestamp formats Vietnam time as MMdd HH:mm with zero-padding', () => {
  // 2026-12-21T14:26:00Z => 2026-12-21 21:26 ICT (UTC+7)
  assert.equal(
    formatBuildTimestamp(new Date('2026-12-21T14:26:00Z')),
    '1221 21:26',
  );
  // 2026-01-04T17:05:00Z => 2026-01-05 00:05 ICT (midnight edge case, month/day zero-padded)
  assert.equal(
    formatBuildTimestamp(new Date('2026-01-04T17:05:00Z')),
    '0105 00:05',
  );
});
