// The week planner: one plan, shared by everyone who can sign in. Kept in the same D1 database as the blog.
// Every save says which version it started from, so two people can't silently undo each other.

// The longest plan to accept, in characters. A real one is about 10,000.
const BIGGEST = 200_000;
const json = (data, status = 200) => Response.json(data, { status });
// Which databases have been checked since this Worker started, so it's only done once.
const ready = new WeakSet();
// Made the first time the planner is opened. `planner` and `calendar_link` only ever have one row, with id 1.
// A backup is stored under the version number the plan had at the time.
const TABLES = [
  'CREATE TABLE IF NOT EXISTS planner (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, data TEXT NOT NULL, by TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS calendar_link (id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS planner_backup (version INTEGER PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL, kept INTEGER NOT NULL)',
];

// The page saves after every change, so keeping every save would only reach back a few minutes.
// This keeps the plan as it was before each spell of changes, or before anything drastic (`keep`).
const BACKUPS = 30;
const APART = 10 * 60_000;
const backUp = (db, version, now, keep) => [
  db
    .prepare(
      'INSERT INTO planner_backup (version, data, updated, kept) SELECT version, data, updated, ? FROM planner WHERE id = 1 AND version = ? AND (? OR NOT EXISTS (SELECT 1 FROM planner_backup WHERE kept > ?)) ON CONFLICT (version) DO NOTHING',
    )
    .bind(now, version, keep ? 1 : 0, now - APART),
  db
    .prepare(
      'DELETE FROM planner_backup WHERE version NOT IN (SELECT version FROM planner_backup ORDER BY version DESC LIMIT ?)',
    )
    .bind(BACKUPS),
];

/** Lists the backups, or opens one with ?version=. Going back to one is an ordinary save, made by the page. */
async function backups(request, db) {
  if (request.method !== 'GET') return json({ error: 'That can’t be done here.' }, 405);
  const version = new URL(request.url).searchParams.get('version');
  if (version === null)
    return json({
      backups: (await db.prepare('SELECT version, updated FROM planner_backup ORDER BY version DESC').all()).results,
    });
  const row = await db
    .prepare('SELECT data FROM planner_backup WHERE version = ?')
    .bind(Number(version) || 0)
    .first();
  return row ? json({ plan: JSON.parse(row.data) }) : json({ error: 'That version isn’t kept any more.' }, 404);
}

/** The secret part of the calendar's address: see it, make a new one (which kills the old), or switch it off. */
async function link(request, db, origin) {
  if (request.method === 'GET')
    return json({ token: (await db.prepare('SELECT token FROM calendar_link WHERE id = 1').first())?.token ?? null });
  if (request.headers.get('Origin') !== origin) return json({ error: 'That didn’t come from this site.' }, 403);
  if (request.method === 'POST') {
    const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await db
      .prepare(
        'INSERT INTO calendar_link (id, token) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET token = excluded.token',
      )
      .bind(token)
      .run();
    return json({ token });
  }
  if (request.method === 'DELETE') {
    await db.prepare('DELETE FROM calendar_link WHERE id = 1').run();
    return json({ token: null });
  }
  return json({ error: 'That can’t be done here.' }, 405);
}

// The saved plan and its version. Version 0 means nothing has been saved yet.
const latest = async (db) => {
  const row = await db.prepare('SELECT version, data, by FROM planner WHERE id = 1').first();
  return row ? { version: row.version, plan: JSON.parse(row.data), by: row.by } : { version: 0, plan: null, by: null };
};

/** Answers /<the locked part>/api/planner, or returns null for anything else. Only call it once you know who's asking. */
export async function planner(request, env, email) {
  const { pathname, origin } = new URL(request.url);
  if (!/^\/\w+\/api\/planner(\/link|\/backups)?$/.test(pathname)) return null;
  if (!env.DB) return json({ error: 'The planner’s storage isn’t connected yet.' }, 503);
  try {
    if (!ready.has(env.DB)) {
      for (const sql of TABLES) await env.DB.prepare(sql).run();
      ready.add(env.DB);
    }
    if (pathname.endsWith('/link')) return await link(request, env.DB, origin);
    if (pathname.endsWith('/backups')) return await backups(request, env.DB);
    if (request.method === 'GET') {
      const { by, ...found } = await latest(env.DB);
      return json(found);
    }
    if (request.method !== 'PUT') return json({ error: 'That can’t be done here.' }, 405);
    if (request.headers.get('Origin') !== origin) return json({ error: 'That didn’t come from this site.' }, 403);

    const raw = await request.text();
    if (raw.length > BIGGEST) return json({ error: 'That plan is too big to save.' }, 413);
    let sent;
    try {
      sent = JSON.parse(raw);
    } catch {}
    const { plan, version, keep } = sent ?? {};
    if (!Number.isInteger(version) || version < 0 || !plan?.grid || !Array.isArray(plan.kids))
      return json({ error: 'That doesn’t look like a plan.' }, 400);

    // The first save adds the row. Later ones only go through if the version is still the one they started from,
    // and the backup is taken in the same step, so there can't be one without the other.
    const data = JSON.stringify(plan);
    const now = Date.now();
    const saved =
      version === 0
        ? await env.DB.prepare(
            'INSERT INTO planner (id, version, data, by, updated) VALUES (1, 1, ?, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING version',
          )
            .bind(data, email, now)
            .first()
        : (
            await env.DB.batch([
              ...backUp(env.DB, version, now, keep === true),
              env.DB.prepare(
                'UPDATE planner SET version = version + 1, data = ?, by = ?, updated = ? WHERE id = 1 AND version = ? RETURNING version',
              ).bind(data, email, now, version),
            ])
          ).at(-1).results[0];
    // Nothing saved means somebody got there first: send back their version so the page can show it.
    if (saved) return json({ version: saved.version });
    const { by, ...found } = await latest(env.DB);
    return json(
      {
        error: by === email ? 'You changed the plan on another device.' : 'Someone else just changed the plan.',
        ...found,
      },
      409,
    );
  } catch (error) {
    console.error('planner', error);
    return json({ error: 'Something broke on our side. Try again in a minute.' }, 500);
  }
}
