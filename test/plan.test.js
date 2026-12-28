// The week planner's rules, and saving without losing anybody's changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as P from '../public/planner/plan.js';
import { planner } from '../src/worker/planner.js';

const fresh = () => P.read(null);
/** Long days: adult 1 is out 6:30am to 5:30pm Monday to Friday, adult 2 6:15am to 5:45pm Monday to Wednesday. */
function busy() {
  const plan = fresh();
  Object.assign(plan.workCfg.adult1, { startTime: '07:00', endTime: '17:00' });
  Object.assign(plan.workCfg.adult2, {
    startTime: '07:00',
    endTime: '17:00',
    travelMins: 45,
    workDays: ['Mon', 'Tue', 'Wed'],
  });
  return plan;
}
const on = (plan, day) => P.gaps(plan).filter((g) => g.day === day);

test('times read naturally and survive a round trip', () => {
  assert.deepEqual([0, 48, 35, 61, 96].map(P.say), ['midnight', 'midday', '8:45am', '3:15pm', 'midnight']);
  for (let s = 0; s < 96; s++) assert.equal(P.toSlot(P.toTime(s)), s);
});

test('both adults at work leaves a gap, lunch included', () => {
  const plan = busy();
  P.fillWork(plan, 'adult1');
  P.fillWork(plan, 'adult2');
  assert.deepEqual(
    on(plan, 'Mon'),
    ['baby', 'child'].map((id) => ({ id, day: 'Mon', start: 26, end: 70 })),
  );
  assert.deepEqual(on(plan, 'Thu'), []);
});

test('school, clubs and childcare count as cover', () => {
  const plan = busy();
  for (const id of ['adult1', 'adult2']) P.fillWork(plan, id);
  for (const id of ['baby', 'child']) P.fillRoutine(plan, id);
  assert.deepEqual(
    on(plan, 'Mon')
      .filter((g) => g.id === 'child')
      .map((g) => [g.start, g.end]),
    [
      [26, 35],
      [68, 70],
    ],
  );
});

test('a parent doing the school run isn’t a gap, but both at work is', () => {
  const plan = fresh();
  P.put(plan, 'child', ['Mon'], 32, 36, 'parenting');
  P.put(plan, 'adult1', ['Mon'], 32, 36, 'work');
  P.put(plan, 'adult2', ['Mon'], 32, 36, 'travel');
  assert.deepEqual(
    on(plan, 'Mon').filter((g) => g.id === 'child'),
    [],
  );
  P.put(plan, 'adult2', ['Mon'], 32, 36, 'work');
  assert.equal(on(plan, 'Mon').filter((g) => g.id === 'child').length, 1);
});

test('filling in work again replaces the old hours', () => {
  const plan = fresh();
  P.fillWork(plan, 'adult1');
  Object.assign(plan.workCfg.adult1, { startTime: '10:00', endTime: '14:00', workDays: ['Tue'], lunchStart: '06:00' });
  P.fillWork(plan, 'adult1');
  assert.deepEqual(P.blocks(plan.grid.adult1.Mon), P.blocks(P.blankDay()));
  assert.deepEqual(P.worked(plan, 'adult1'), { work: 16, lunch: 0, travel: 4, target: 150 });
  plan.workCfg.adult1.endTime = '09:00';
  assert.match(P.fillWork(plan, 'adult1'), /end after/);
});

test('auto parenting uses whoever is around', () => {
  const plan = fresh();
  P.put(plan, 'adult1', ['Mon'], 40, 48, 'work');
  P.fillParenting(plan);
  assert.deepEqual(
    [plan.grid.child.Mon[40], plan.grid.adult2.Mon[40], plan.grid.child.Mon[50]],
    ['parenting', 'parenting', 'wider_family'],
  );
});

test('saving small and reading back gives the same plan', () => {
  const plan = fresh();
  P.fillWork(plan, 'adult1');
  P.addPerson(plan, 'child');
  const packed = JSON.stringify(P.pack(plan));
  assert.ok(packed.length < 8000);
  assert.deepEqual(P.read(JSON.parse(packed)), plan);
});

test('reads the old tool’s export, and shrugs off nonsense', () => {
  const old = {
    kids: [{ id: 'child', type: 'child', label: 'Child', color: '#a29bfe' }],
    names: { child: 'Sam' },
    grid: { child: { Mon: { 36: 'school' } } },
    typeColors: { work: '#123456', free: 'url(x)' },
  };
  const plan = P.read(old);
  assert.deepEqual(
    [plan.names.child, plan.grid.child.Mon[36], plan.grid.child.Mon[40], plan.typeColors],
    ['Sam', 'school', 'free', { work: '#123456' }],
  );
  for (const junk of [
    null,
    [],
    'x',
    {
      kids: [{ id: '__proto__', type: 'baby' }, null],
      grid: {
        adult1: {
          Mon: [
            ['toString', 5],
            ['work', 1e9],
          ],
        },
      },
    },
  ])
    assert.equal(P.read(junk).grid.adult1.Mon.length, 96);
});

function db() {
  const sql = new DatabaseSync(':memory:');
  const make = (q, args) => ({
    bind: (...a) => make(q, a),
    run: async () => sql.prepare(q).run(...args),
    first: async () => sql.prepare(q).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(q).all(...args) }),
  });
  return { DB: { prepare: (q) => make(q, []), batch: (list) => Promise.all(list.map((s) => s.all())) } };
}
const call = async (env, who, method, body, origin = 'https://x') => {
  const r = await planner(
    new Request('https://x/planner/api/planner', {
      method,
      body: body && JSON.stringify(body),
      headers: { Origin: origin },
    }),
    env,
    who,
  );
  return { status: r.status, data: await r.json() };
};

test('two people can’t overwrite each other', async () => {
  const env = db();
  const plan = P.pack(fresh());
  assert.deepEqual((await call(env, 'a@x', 'GET')).data, { version: 0, plan: null });
  assert.deepEqual((await call(env, 'a@x', 'PUT', { version: 0, plan })).data, { version: 1 });
  assert.equal((await call(env, 'b@x', 'PUT', { version: 0, plan })).status, 409);
  assert.deepEqual((await call(env, 'b@x', 'PUT', { version: 1, plan })).data, { version: 2 });
  const late = await call(env, 'a@x', 'PUT', { version: 1, plan });
  assert.deepEqual([late.status, late.data.version], [409, 2]);
  assert.ok(!JSON.stringify(late.data).includes('@'));
});

test('refuses other sites, junk and missing storage', async () => {
  const env = db();
  assert.equal((await call(env, 'a@x', 'PUT', { version: 0, plan: P.pack(fresh()) }, 'https://evil')).status, 403);
  assert.equal((await call(env, 'a@x', 'PUT', { version: 0, plan: {} })).status, 400);
  assert.equal((await call({}, 'a@x', 'GET')).status, 503);
  assert.equal(await planner(new Request('https://x/planner/blog'), env, 'a@x'), null);
});

test('earlier versions are kept, but not every tap', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 1) });
  const env = db();
  const list = async (q = '', method = 'GET') => {
    const r = await planner(new Request(`https://x/planner/api/planner/backups${q}`, { method }), env, 'a@x');
    return { status: r.status, ...(await r.json()) };
  };
  let version = 0;
  const save = async (name, keep) => {
    const plan = P.pack(fresh());
    plan.names.adult1 = name;
    const r = await call(env, 'a@x', 'PUT', { version, plan, keep });
    assert.equal(r.status, 200);
    version = r.data.version;
  };
  await save('One');
  assert.deepEqual((await list()).backups, []);
  await save('Two');
  await save('Three');
  assert.deepEqual(
    (await list()).backups.map((b) => b.version),
    [1],
    'one for this spell of changes',
  );
  await save('Four', true);
  assert.deepEqual(
    (await list()).backups.map((b) => b.version),
    [3, 1],
    'and one before anything drastic',
  );
  assert.equal((await list('?version=3')).plan.names.adult1, 'Three');
  // Someone saving over a newer plan changes nothing, backups included.
  assert.equal((await call(env, 'b@x', 'PUT', { version: 2, plan: P.pack(fresh()), keep: true })).status, 409);
  assert.equal((await list()).backups.length, 2);
  for (let i = 0; i < 40; i++) {
    t.mock.timers.tick(11 * 60_000);
    await save(`Later ${i}`);
  }
  const { backups } = await list();
  assert.equal(backups.length, 30);
  assert.equal((await list(`?version=${backups[0].version}`)).plan.names.adult1, 'Later 38');
  assert.ok(!JSON.stringify(backups).includes('@'));
  assert.equal((await list('?version=1')).status, 404);
  assert.equal((await list('?version=x')).status, 404);
  assert.equal((await list('', 'DELETE')).status, 405);
});

test('one adult, or lots', () => {
  const plan = fresh();
  assert.equal(P.removePerson(plan, 'adult1'), '');
  assert.match(P.removePerson(plan, 'adult2'), /at least one adult/);
  P.put(plan, 'adult2', ['Mon'], 40, 48, 'work');
  assert.deepEqual(
    on(plan, 'Mon').map((g) => [g.id, g.start, g.end]),
    [
      ['baby', 40, 48],
      ['child', 40, 48],
    ],
    'alone at work leaves a gap',
  );
  P.fillParenting(plan);
  assert.equal(plan.grid.child.Mon[50], 'parenting', 'alone isn’t the whole family');
  assert.deepEqual(P.read(JSON.parse(JSON.stringify(P.pack(plan)))), plan);

  P.addPerson(plan, 'adult');
  const gran = plan.adults[1].id;
  assert.notEqual(plan.names[gran], plan.names.adult2);
  assert.deepEqual(on(plan, 'Mon'), [], 'someone else is around');
  assert.equal(P.fillWork(plan, gran), '');
  assert.ok(on(plan, 'Mon').length);
  assert.deepEqual(P.read(JSON.parse(JSON.stringify(P.pack(plan)))), plan);
  while (!P.addPerson(plan, 'adult'));
  assert.equal(plan.adults.length, P.MOST.adults);
  assert.equal(new Set(Object.values(plan.names)).size, P.people(plan).length, 'everyone gets a different name');
});

test('plans from before adults could change keep both', () => {
  const { adults, ...old } = P.pack(fresh());
  old.names.adult2 = 'Jo';
  const plan = P.read(old);
  assert.deepEqual([plan.adults.map((a) => a.id), plan.names.adult2], [['adult1', 'adult2'], 'Jo']);
  for (const junk of [[], [null, { id: '__proto__' }, { id: 'a b' }], 'x'])
    assert.ok(P.read({ adults: junk }).adults.length >= 1);
});
