// The planner as a calendar that Apple and Google can subscribe to. Calendar apps colour whole calendars, not single events, so there's
// one for each person: /calendar/<secret>/<person>.ics, /calendar/<secret>/holidays.ics, or /calendar/<secret>.ics for everything.
// Calendar apps can't sign in, so this sits outside the lock and the long secret address is the key.
import {
  DAYS,
  SLOTS,
  TYPES,
  addDays,
  blocks,
  holidayOn,
  people,
  read,
  today,
  weekday,
} from '../../public/planner/plan.js';

// How many days to include, before and after today.
const BACK = 14;
const AHEAD = 182;
// Add one whenever the wording or layout below changes, or calendars keep showing the old version until the plan is next edited.
const FORMAT = 2;

// Commas, semicolons, backslashes and new lines mean something in calendar files, so they need marking as ordinary text.
const escape = (text) => text.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
/** Calendar files wrap at 75 bytes, without splitting a letter in two. */
function fold(line) {
  if (line.length < 25) return line;
  let out = '';
  let used = 0;
  for (const letter of line) {
    const code = letter.codePointAt(0);
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (used + size > 74) {
      out += '\r\n ';
      used = 1;
    }
    out += letter;
    used += size;
  }
  return out;
}
// Dates and times the way calendar files write them: 20270215, and 20270215T093000. Midnight at the end is the next day's start.
const compact = (date) => date.replaceAll('-', '');
const at = (date, slot) =>
  slot >= SLOTS
    ? `${compact(addDays(date, 1))}T000000`
    : `${compact(date)}T${String(Math.floor(slot / 4)).padStart(2, '0')}${String((slot % 4) * 15).padStart(2, '0')}00`;

// The rules for when UK clocks change, so 9am stays 9am all year. Calendar files have to carry these with them.
const LONDON = `BEGIN:VTIMEZONE
TZID:Europe/London
BEGIN:DAYLIGHT
TZOFFSETFROM:+0000
TZOFFSETTO:+0100
TZNAME:BST
DTSTART:19810329T010000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0100
TZOFFSETTO:+0000
TZNAME:GMT
DTSTART:19961027T020000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`.split('\n');

// Initials, or as many letters as it takes to tell people apart.
function called(plan, id) {
  const name = [...plan.names[id]];
  const others = Object.entries(plan.names)
    .filter(([other]) => other !== id)
    .map(([, n]) => n.toLowerCase());
  let n = plan.calendar.names ? name.length : 1;
  while (n < name.length && others.some((o) => o.startsWith(name.slice(0, n).join('').toLowerCase()))) n++;
  return name.slice(0, n).join('').trim();
}

/** What happens on each weekday of one of the plan's weeks, with people doing the same thing put together. */
function outline(plan, grid, chosen) {
  const { types } = plan.calendar;
  const out = {};
  for (const day of DAYS) {
    // Events so far today, by what and when, so two people at work 9 to 5 make one event with both their names.
    const together = new Map();
    for (const { id } of people(plan)) {
      if (chosen && !chosen.includes(id)) continue;
      // Leaving lunch out shouldn't cut the working day in two.
      const times = types.includes('lunch') ? grid[id][day] : grid[id][day].map((t) => (t === 'lunch' ? 'work' : t));
      for (const b of blocks(times)) {
        if (!types.includes(b.type)) continue;
        const key = `${b.type}-${b.start}-${b.end}`;
        if (!together.has(key)) together.set(key, { ...b, key, who: [] });
        together.get(key).who.push(called(plan, id));
      }
    }
    out[day] = [...together.values()].map(({ who, ...b }) => ({
      ...b,
      title: fold(`SUMMARY:${escape(`${who.join(', ')}: ${TYPES[b.type].label}`)}`),
    }));
  }
  return out;
}

/** `only` is a person's id, or 'holidays'. Leave it out for everything in one calendar. */
export function write(plan, { updated, now, only, host = 'localhost' }) {
  const stamp = `${new Date(updated).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
  const [first, last] = [addDays(now, -BACK), addDays(now, AHEAD)];
  const chosen = only ? [only] : plan.calendar.people;
  const weeks = { term: outline(plan, plan.grid, chosen), holiday: outline(plan, plan.holidayGrid, chosen) };
  const title = !only ? 'Week planner' : only === 'holidays' ? 'School holidays' : `Planner: ${called(plan, only)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Family Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    fold(`X-WR-CALNAME:${escape(title)}`),
    'X-WR-TIMEZONE:Europe/London',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...LONDON,
  ];
  // Adds one event. TRANSPARENT means it doesn't mark you as busy.
  const event = (uid, ...more) =>
    lines.push(
      'BEGIN:VEVENT',
      `UID:${only ? `${only}-` : ''}${uid}@${host}`,
      `DTSTAMP:${stamp}`,
      'TRANSP:TRANSPARENT',
      ...more,
      'END:VEVENT',
    );
  const used = new Set();
  // All-day events for the holiday dates. The end date is the day after, which is how calendar files count.
  for (const h of plan.holidays) {
    if (only && only !== 'holidays') break;
    if (h.end < first || h.start > last) continue;
    // Two holidays can share the same dates, but every event needs its own id.
    let uid = `holiday-${h.start}-${h.end}`;
    while (used.has(uid)) uid += '-also';
    used.add(uid);
    event(
      uid,
      `DTSTART;VALUE=DATE:${compact(h.start)}`,
      `DTEND;VALUE=DATE:${compact(addDays(h.end, 1))}`,
      fold(`SUMMARY:${escape(h.name)}`),
    );
  }
  // Every day in turn, using whichever of the plan's two weeks applies to it.
  for (let date = first; date <= last; date = addDays(date, 1)) {
    for (const e of weeks[holidayOn(plan, date) ? 'holiday' : 'term'][weekday(date)]) {
      event(
        `${date}-${e.key}`,
        `DTSTART;TZID=Europe/London:${at(date, e.start)}`,
        `DTEND;TZID=Europe/London:${at(date, e.end)}`,
        e.title,
      );
    }
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

/** Answers the calendar addresses, or returns null so the usual "no page here" is shown. */
export async function calendar(request, env) {
  const [, token, only] =
    new URL(request.url).pathname.match(/^\/calendar\/([0-9a-f]{48})(?:\/(\w{1,40}))?\.ics$/) ?? [];
  if (!token || !env.DB || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  let row;
  try {
    row = await env.DB.prepare(
      'SELECT planner.version, planner.data, planner.updated FROM calendar_link JOIN planner ON planner.id = 1 WHERE calendar_link.token = ?',
    )
      .bind(token)
      .first();
  } catch (error) {
    if (/no such table/i.test(error.message)) return null; // nobody has opened the planner yet
    // Anything else is a passing fault. Saying "not found" could make a calendar app give up on the link for good.
    console.error('calendar', error);
    return new Response('Try again shortly.', { status: 503, headers: { 'Retry-After': '300' } });
  }
  if (!row) return null;
  const plan = read(JSON.parse(row.data));
  if (only && only !== 'holidays' && !people(plan).some((p) => p.id === only)) return null; // they've been removed
  const now = today();
  // A label for this version. Calendar apps send it back next time, and get a short 'nothing new' if it still matches.
  const tag = `"${FORMAT}-${row.version}-${now}"`;
  const headers = { ETag: tag, 'Cache-Control': 'private, no-cache', 'X-Robots-Tag': 'noindex' };
  if (request.headers.get('If-None-Match')?.replace(/^W\//, '') === tag)
    return new Response(null, { status: 304, headers });
  return new Response(write(plan, { updated: row.updated, now, only, host: new URL(request.url).hostname }), {
    headers: {
      ...headers,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="week-planner.ics"',
    },
  });
}
