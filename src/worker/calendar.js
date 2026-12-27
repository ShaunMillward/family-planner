// The planner as a calendar that Apple and Google can subscribe to. Calendar apps colour whole calendars, not single events, so there's
// one for each person: /calendar/<secret>/<person>.ics, /calendar/<secret>/holidays.ics, or /calendar/<secret>.ics for everything.
// Calendar apps can't sign in, so this sits outside the lock and the long secret address is the key.
import { SLOTS, TYPES, addDays, blocks, holidayOn, people, read, today, weekday } from '../../public/planner/plan.js';

const BACK = 14;
const AHEAD = 182;
// Add one whenever the wording or layout below changes, or calendars keep showing the old version until the plan is next edited.
const FORMAT = 2;

const escape = (text) => text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** Calendar files wrap at 75 bytes, without splitting a letter in two. */
function fold(line) {
  if (line.length < 25) return line;
  let out = '';
  let used = 0;
  for (const letter of line) {
    const code = letter.codePointAt(0);
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (used + size > 74) { out += '\r\n '; used = 1; }
    out += letter;
    used += size;
  }
  return out;
}
const compact = (date) => date.replaceAll('-', '');
const at = (date, slot) => (slot >= SLOTS ? `${compact(addDays(date, 1))}T000000` : `${compact(date)}T${String(Math.floor(slot / 4)).padStart(2, '0')}${String((slot % 4) * 15).padStart(2, '0')}00`);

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
  const others = Object.entries(plan.names).filter(([other]) => other !== id).map(([, n]) => n.toLowerCase());
  let n = plan.calendar.names ? name.length : 1;
  while (n < name.length && others.some((o) => o.startsWith(name.slice(0, n).join('').toLowerCase()))) n++;
  return name.slice(0, n).join('').trim();
}

/** What happens on each weekday of one of the plan's weeks, with people doing the same thing put together. */
function outline(plan, grid, chosen) {
  const { types } = plan.calendar;
  const out = {};
  for (const [day] of Object.entries(grid.adult1)) {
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
    out[day] = [...together.values()].map(({ who, ...b }) => ({ ...b, title: fold(`SUMMARY:${escape(`${who.join(', ')}: ${TYPES[b.type].label}`)}`) }));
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
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', fold(`X-WR-CALNAME:${escape(title)}`), 'X-WR-TIMEZONE:Europe/London', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...LONDON];
  const event = (uid, ...more) => lines.push('BEGIN:VEVENT', `UID:${only ? `${only}-` : ''}${uid}@${host}`, `DTSTAMP:${stamp}`, 'TRANSP:TRANSPARENT', ...more, 'END:VEVENT');
  for (const h of plan.holidays) {
    if (only && only !== 'holidays') break;
    if (h.end < first || h.start > last) continue;
    event(`holiday-${h.start}-${h.end}`, `DTSTART;VALUE=DATE:${compact(h.start)}`, `DTEND;VALUE=DATE:${compact(addDays(h.end, 1))}`, fold(`SUMMARY:${escape(h.name)}`));
  }
  for (let date = first; date <= last; date = addDays(date, 1)) {
    for (const e of weeks[holidayOn(plan, date) ? 'holiday' : 'term'][weekday(date)]) {
      event(`${date}-${e.key}`, `DTSTART;TZID=Europe/London:${at(date, e.start)}`, `DTEND;TZID=Europe/London:${at(date, e.end)}`, e.title);
    }
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

/** Answers the calendar addresses, or returns null so the usual "no page here" is shown. */
export async function calendar(request, env) {
  const [, token, only] = new URL(request.url).pathname.match(/^\/calendar\/([0-9a-f]{48})(?:\/(\w{1,40}))?\.ics$/) ?? [];
  if (!token || !env.DB || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  let row;
  try {
    row = await env.DB.prepare('SELECT planner.version, planner.data, planner.updated FROM calendar_link JOIN planner ON planner.id = 1 WHERE calendar_link.token = ?').bind(token).first();
  } catch {
    return null; // nobody has opened the planner yet
  }
  if (!row) return null;
  const plan = read(JSON.parse(row.data));
  if (only && only !== 'holidays' && !people(plan).some((p) => p.id === only)) return null; // they've been removed
  const now = today();
  const tag = `"${FORMAT}-${row.version}-${now}"`;
  const headers = { ETag: tag, 'Cache-Control': 'private, no-cache', 'X-Robots-Tag': 'noindex' };
  if (request.headers.get('If-None-Match')?.replace(/^W\//, '') === tag) return new Response(null, { status: 304, headers });
  return new Response(write(plan, { updated: row.updated, now, only, host: new URL(request.url).hostname }), { headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="week-planner.ics"' } });
}
