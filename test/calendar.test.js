// The planner as a calendar, and the secret address that opens it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as P from '../public/planner/plan.js';
import { calendar, write } from '../src/worker/calendar.js';
import { planner } from '../src/worker/planner.js';

const plain = (ics) => ics.replaceAll('\r\n ', '');
const events = (ics) =>
  plain(ics)
    .split('BEGIN:VEVENT')
    .slice(1)
    .map((e) =>
      Object.fromEntries(
        e
          .trim()
          .split('\r\n')
          .map((l) => [l.slice(0, l.indexOf(':')).split(';')[0], l.slice(l.indexOf(':') + 1)]),
      ),
    );
const make = (plan, now = '2027-02-10') => write(plan, { updated: Date.UTC(2027, 0, 1), now });
function family() {
  const plan = P.read(null);
  P.fillWork(plan, 'adult1');
  P.fillRoutine(plan, 'child');
  P.copyTerm(plan);
  P.addHoliday(plan, { name: 'Half-term, at last', start: '2027-02-15', end: '2027-02-19' });
  return plan;
}

test('holidays swap the week over, and school disappears', () => {
  const list = events(make(family()));
  const on = (date) => list.filter((e) => e.DTSTART.startsWith(date)).map((e) => e.SUMMARY);
  assert.deepEqual(on('20270212T'), ['Adult 1: Work', 'C: School', 'C: After-school club']);
  assert.deepEqual(on('20270215'), ['Half-term\\, at last', 'Adult 1: Work']);
  assert.deepEqual(on('20270222T'), ['Adult 1: Work', 'C: School', 'C: After-school club']);
  assert.equal(list.find((e) => e.UID.startsWith('holiday')).DTEND, '20270220', 'the last day is included');
});

test('lunch only splits work when it’s asked for', () => {
  const plan = family();
  const work = () =>
    events(make(plan))
      .filter((e) => e.DTSTART.startsWith('20270212T') && e.SUMMARY.endsWith(': Work'))
      .map((e) => [e.DTSTART.slice(9), e.DTEND.slice(9)]);
  assert.deepEqual(work(), [['090000', '170000']]);
  plan.calendar.types.push('lunch');
  assert.equal(work().length, 2);
});

test('names, people and shared times', () => {
  const plan = family();
  plan.names.child = 'Zoë; "Zed"';
  plan.names.adult1 = 'Sam';
  plan.calendar = { names: true, people: ['child', 'baby'], types: ['childcare', 'school'] };
  for (const id of ['child', 'baby']) P.put(plan, id, ['Sat'], 40, 48, 'childcare');
  const all = events(make(plan)).map((e) => e.SUMMARY);
  assert.ok(all.includes('Baby\\, Zoë\\; "Zed": Paid childcare'));
  assert.ok(!all.some((s) => s.includes('Sam')));
});

test('each person, and the holidays, can have their own calendar', () => {
  const plan = family();
  plan.calendar.people = ['adult2']; // only affects the calendar with everyone in
  P.put(plan, 'adult1', ['Mon'], 72, 76, 'parenting');
  P.put(plan, 'child', ['Mon'], 72, 76, 'parenting');
  const one = (only) => write(plan, { updated: 0, now: '2027-02-10', only });
  const said = (only) => [...new Set(events(one(only)).map((e) => e.SUMMARY))].sort();
  assert.deepEqual(said('adult1'), ['Adult 1: Parenting', 'Adult 1: Work']);
  assert.deepEqual(said('child'), ['C: After-school club', 'C: Parenting', 'C: School']);
  assert.deepEqual(said('holidays'), ['Half-term\\, at last']);
  assert.match(one('child'), /X-WR-CALNAME:Planner: C\r\n/);
  const ids = ['adult1', 'child', 'holidays'].flatMap((x) => events(one(x)).map((e) => e.UID));
  assert.equal(new Set(ids).size, ids.length);
});

test('late nights end the next day, and every event is unique', () => {
  const plan = family();
  P.put(plan, 'adult1', ['Wed'], 88, 96, 'work');
  const list = events(make(plan));
  assert.equal(list.find((e) => e.DTSTART === '20270331T220000').DTEND, '20270401T000000');
  assert.equal(new Set(list.map((e) => e.UID)).size, list.length);
});

test('lines stay within 75 bytes', () => {
  const plan = family();
  plan.holidays[0].name = 'é'.repeat(40);
  for (const line of make(plan).split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});

test('dates: sensible ones only', () => {
  const plan = P.read({
    kids: [],
    holidays: [{ name: 'x', start: '2027-02-31', end: '2027-03-01' }, { start: '2027-05-03', end: '2027-05-03' }, null],
  });
  assert.deepEqual(plan.holidays, [{ name: 'Holiday', start: '2027-05-03', end: '2027-05-03' }]);
  assert.match(P.addHoliday(plan, { start: '2027-05-03', end: '2027-05-01' }), /on or after/);
  assert.equal(P.today(new Date('2027-06-30T23:30Z')), '2027-07-01');
  assert.equal(P.weekday('2027-02-15'), 'Mon');
});

test('older plans get a holiday week without school', () => {
  const old = P.read(null);
  P.fillRoutine(old, 'child');
  const { holidayGrid, holidays, calendar: _, ...before } = P.pack(old);
  const plan = P.read(before);
  assert.ok(plan.grid.child.Mon.includes('school'));
  assert.ok(!plan.holidayGrid.child.Mon.includes('school'));
});

function db() {
  const sql = new DatabaseSync(':memory:');
  const go = (q, args) => ({
    bind: (...a) => go(q, a),
    run: async () => sql.prepare(q).run(...args),
    first: async () => sql.prepare(q).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(q).all(...args) }),
  });
  return { DB: { prepare: (q) => go(q, []), batch: (list) => Promise.all(list.map((s) => s.all())) } };
}
const link = async (env, method, origin = 'https://x') =>
  await planner(new Request('https://x/planner/api/planner/link', { method, headers: { Origin: origin } }), env, 'a@x');
const fetchIt = (env, token, headers) => calendar(new Request(`https://x/calendar/${token}.ics`, { headers }), env);

test('only the current secret address works', async () => {
  const env = db();
  assert.equal(await fetchIt(env, 'a'.repeat(48)), null);
  assert.deepEqual(await (await link(env, 'GET')).json(), { token: null });
  assert.equal((await link(env, 'POST', 'https://evil')).status, 403);
  const { token } = await (await link(env, 'POST')).json();
  assert.match(token, /^[0-9a-f]{48}$/);
  assert.equal(await fetchIt(env, token), null, 'nothing to show before a plan is saved');
  await planner(
    new Request('https://x/planner/api/planner', {
      method: 'PUT',
      headers: { Origin: 'https://x' },
      body: JSON.stringify({ version: 0, plan: P.pack(family()) }),
    }),
    env,
    'a@x',
  );
  const found = await fetchIt(env, token);
  assert.equal(found.headers.get('Content-Type'), 'text/calendar; charset=utf-8');
  assert.ok(!(await found.text()).includes('a@x'));
  assert.equal((await fetchIt(env, token, { 'If-None-Match': found.headers.get('ETag') })).status, 304);
  assert.equal(
    await fetchIt(
      env,
      token.replace(/^./, (c) => (c === '0' ? '1' : '0')),
    ),
    null,
  );
  assert.ok(await fetchIt(env, `${token}/child`));
  assert.ok(await fetchIt(env, `${token}/holidays`));
  for (const bad of ['nobody', '__proto__', 'constructor']) assert.equal(await fetchIt(env, `${token}/${bad}`), null);
  const next = await (await link(env, 'POST')).json();
  assert.equal(await fetchIt(env, `${token}/child`), null);
  assert.equal(await fetchIt(env, token), null);
  assert.ok(await fetchIt(env, next.token));
  await link(env, 'DELETE');
  assert.equal(await fetchIt(env, next.token), null);
});

test('a published list only fills the holes', () => {
  const list = [
    ['2026-12-21', '2027-01-01'],
    ['2027-02-15', '2027-02-19'],
    ['2027-03-26', '2027-04-09'],
    ['2027-05-03', '2027-05-03'],
  ].map(([start, end]) => ({ name: 'Off', start, end }));
  const plan = P.read(null);
  P.addHoliday(plan, { name: 'Our Easter', start: '2027-03-29', end: '2027-04-12' });
  P.addHoliday(plan, { name: 'Training day', start: '2027-02-22', end: '2027-02-22' });
  const add = P.missing(plan, list, '2027-01-02');
  assert.deepEqual(
    add.map((h) => h.start),
    ['2027-02-15', '2027-05-03'],
  ); // one's over, and Easter is already there
  for (const h of add) assert.equal(P.addHoliday(plan, h), '');
  assert.equal(P.missing(plan, list, '2027-01-02').length, 0);
});

test('an empty week is noticed', () => {
  const plan = P.read(null);
  assert.ok(P.empty(plan));
  P.fillWork(plan, 'adult1');
  assert.ok(!P.empty(plan));
  assert.ok(P.empty(P.week(plan, 'holiday')));
  P.copyTerm(plan);
  assert.ok(!P.empty(P.week(plan, 'holiday')));
});
