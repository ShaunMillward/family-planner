// Catches typing slips when a new year of school holidays is added.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../public/planner/plan.js';
import { HOLIDAYS } from '../public/planner/holidays.js';

test('the school holidays list has no slips', () => {
  let last = '';
  for (const h of HOLIDAYS) {
    assert.ok(h.name && h.start > last && h.end >= h.start, h.start);
    for (const d of [h.start, h.end]) assert.ok(!['Sat', 'Sun'].includes(P.weekday(d)), d);
    last = h.end;
  }
});
