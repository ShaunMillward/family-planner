// The planner's rules, kept apart from the page so they can be tested. The calendar link uses them too.
// A plan holds two weeks: `grid` for term time and `holidayGrid` for the dates listed in `holidays`.
// A day is 96 quarter-hours, 0 (midnight) to 95 (11:45pm).
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const SLOTS = 96;

// Everything someone can be doing, in the order the lists show them. Families can choose their own colours.
export const TYPES = {
  work: { label: 'Work', color: '#e8445a' },
  travel: { label: 'Travel', color: '#7b8cde' },
  lunch: { label: 'Lunch break', color: '#ffb347' },
  parenting: { label: 'Parenting', color: '#f087c3' },
  childcare: { label: 'Paid childcare', color: '#ffd166' },
  school: { label: 'School', color: '#a29bfe' },
  afterschool: { label: 'After-school club', color: '#c3a0fe' },
  pickup_friend: { label: 'Friend pick-up', color: '#74b9ff' },
  pickup_family: { label: 'Family pick-up', color: '#55efc4' },
  wider_family: { label: 'With family', color: '#fd79a8' },
  free: { label: 'Free', color: '#06d6a0' },
  sleeping: { label: 'Sleeping', color: '#8f88ad' },
};
// Which of those make sense for whom.
export const TYPES_FOR = {
  adult: ['work', 'travel', 'lunch', 'parenting', 'free', 'sleeping', 'wider_family', 'childcare'],
  baby: ['childcare', 'parenting', 'wider_family', 'free', 'sleeping'],
  child: [
    'school',
    'afterschool',
    'pickup_friend',
    'pickup_family',
    'parenting',
    'wider_family',
    'childcare',
    'free',
    'sleeping',
  ],
};
/** Who a new plan starts with. People can be added and removed, down to one adult. */
const ADULTS = [{ id: 'adult1' }, { id: 'adult2' }];
const KIDS = [
  { id: 'baby', type: 'baby' },
  { id: 'child', type: 'child' },
];
export const MOST = { adults: 8, kids: 12 };

const WEEKDAYS = DAYS.slice(0, 5);
// What the work and school forms start with.
const WORK = {
  totalHours: 37.5,
  workDays: WEEKDAYS,
  travelMins: 30,
  startTime: '09:00',
  endTime: '17:00',
  lunchStart: '12:00',
  lunchDuration: 30,
};
const ROUTINE = {
  schoolDays: WEEKDAYS,
  startTime: '08:45',
  endTime: '15:15',
  afterschoolEnd: '17:00',
  childcareDays: WEEKDAYS,
  childcareStart: '07:30',
  childcareEnd: '17:30',
};

// Between clock times and quarter-hours: '09:30' is 38, and back again. Odd minutes go to the nearest quarter.
export const toSlot = (time) => {
  const [h, m] = time.split(':').map(Number);
  return Math.min(SLOTS, h * 4 + Math.round(m / 15));
};
export const toTime = (slot) =>
  `${String(Math.floor(slot / 4) % 24).padStart(2, '0')}:${String((slot % 4) * 15).padStart(2, '0')}`;
// A quarter-hour as people would say it: '9:30am', 'midday'.
export const say = (slot) => {
  const h = Math.floor(slot / 4) % 24;
  const m = (slot % 4) * 15;
  if (!m && h === 0) return 'midnight';
  if (!m && h === 12) return 'midday';
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
};
// A number of quarter-hours as a length: '7h 30m'.
export const hours = (slots) => `${Math.floor(slots / 4)}h${slots % 4 ? ` ${(slots % 4) * 15}m` : ''}`;

// What a blank day has: asleep until 7am and from 9pm, and free in between.
const usual = (slot) => (slot < 28 || slot >= 84 ? 'sleeping' : 'free');
export const blankDay = () => Array.from({ length: SLOTS }, (_, s) => usual(s));
export const blankWeek = () => Object.fromEntries(DAYS.map((d) => [d, blankDay()]));
// Everyone in the plan, adults first.
export const people = (plan) => [...plan.adults, ...plan.kids];

/** The plan as seen in 'term' or 'holiday' time. It shares the plan's own days, so changing one changes the other. */
export const week = (plan, season) => (season === 'holiday' ? { ...plan, grid: plan.holidayGrid } : plan);

/** Days as people would say them: 'every day', 'Mon to Fri' or 'Mon, Wed'. Three or more in a row become a range. */
export function dayList(list) {
  if (list.length === DAYS.length) return 'every day';
  const runs = [];
  for (const d of DAYS.filter((x) => list.includes(x))) {
    const run = runs.at(-1);
    if (run && DAYS.indexOf(d) === DAYS.indexOf(run.at(-1)) + 1) run.push(d);
    else runs.push([d]);
  }
  return runs.map((run) => (run.length > 2 ? `${run[0]} to ${run.at(-1)}` : run.join(', '))).join(', ');
}

/** Whether nobody has put anything in this week yet. */
export const empty = (plan) =>
  people(plan).every(({ id }) => DAYS.every((d) => plan.grid[id][d].every((t) => t === 'free' || t === 'sleeping')));

// --- Dates, always as YYYY-MM-DD ---

// Today in the UK, wherever the code is running.
export const today = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (date) => DAYS[(new Date(`${date}T00:00Z`).getUTCDay() + 6) % 7];
// A real date: right shape, and not something like 30 February.
const isDate = (v) => /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00Z`)) && addDays(v, 0) === v;
// The holiday a date falls in, if any.
export const holidayOn = (plan, date) => plan.holidays.find((h) => h.start <= date && date <= h.end);

// Adds a holiday, keeping them in date order. Returns a message if something's wrong with it.
export function addHoliday(plan, { name, start, end }) {
  if (!isDate(start) || !isDate(end)) return 'Add a first and last day.';
  if (end < start) return 'The last day needs to be on or after the first.';
  if (plan.holidays.length >= 60) return 'That’s as many dates as the planner can hold. Remove some old ones first.';
  plan.holidays.push({ name: words(name, 'Holiday'), start, end });
  plan.holidays.sort((a, b) => a.start.localeCompare(b.start));
  return '';
}

/** The ones from a published list still worth adding: not over yet, and not overlapping a date that's already there. */
export const missing = (plan, list, now = today()) =>
  list.filter((h) => h.end >= now && !plan.holidays.some((x) => x.start <= h.end && x.end >= h.start));

/** What the calendar link shows to begin with. */
const CALENDAR = {
  names: false,
  people: null,
  types: ['work', 'parenting', 'childcare', 'school', 'afterschool', 'pickup_friend', 'pickup_family'],
};

/** Neighbouring quarter-hours of the same thing, as [{ type, start, end }]. */
export function blocks(day) {
  const out = [];
  day.forEach((type, s) => {
    const last = out.at(-1);
    if (last?.type === type) last.end = s + 1;
    else out.push({ type, start: s, end: s + 1 });
  });
  return out;
}

// --- Reading plans, including ones exported from the old scheduling tool ---

// Small checks for read() below. Each takes a value that could be anything, and returns it if it makes sense
// or `or` if not.
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const time = (v, or) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : or);
const number = (v, or, max) => (Number.isFinite(v) && v >= 0 ? Math.min(v, max) : or);
const days = (v, or) => (Array.isArray(v) ? DAYS.filter((d) => v.includes(d)) : or);
const hex = (v) => /^#[0-9a-f]{6}$/i.test(v);
const words = (v, or) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 40) : or);

// One day, from either way of saving it.
function readDay(raw) {
  const day = blankDay();
  if (Array.isArray(raw)) {
    let s = 0; // saved as [[type, how many quarter-hours], ...]
    for (const run of raw) {
      if (!Array.isArray(run) || !Object.hasOwn(TYPES, run[0])) continue;
      for (let n = Math.min(Number(run[1]) || 0, SLOTS); n > 0 && s < SLOTS; n--) day[s++] = run[0];
    }
  } else {
    for (let s = 0; s < SLOTS; s++) if (Object.hasOwn(TYPES, object(raw)[s])) day[s] = raw[s]; // the old tool's way
  }
  return day;
}

/** Turns anything into a complete, safe plan. */
export function read(raw) {
  const from = object(raw);
  const seen = new Set();
  // Someone with a sensible id that nobody else has. __proto__ is refused because it means something special in JavaScript.
  const proper = (m) => m && /^\w{1,40}$/.test(m.id) && m.id !== '__proto__' && !seen.has(m.id) && seen.add(m.id);
  // Plans saved before adults could be added or removed always had these two.
  const listed = (Array.isArray(from.adults) ? from.adults : ADULTS).filter(proper).slice(0, MOST.adults);
  const adults = (listed.length ? listed : ADULTS.slice(0, 1)).map(({ id }) => ({ id, type: 'adult' }));
  seen.add(adults[0].id);
  const kids = (Array.isArray(from.kids) ? from.kids : KIDS)
    .filter((k) => (k?.type === 'baby' || k?.type === 'child') && proper(k))
    .slice(0, MOST.kids)
    .map(({ id, type, label }) => ({ id, type, label: words(label, type === 'baby' ? 'Baby' : 'Child') }));
  const plan = {
    adults,
    kids,
    names: {},
    grid: {},
    workCfg: {},
    schoolCfg: {},
    typeColors: {},
    holidayGrid: {},
    holidays: [],
    calendar: structuredClone(CALENDAR),
  };
  const names = object(from.names);
  adults.forEach(({ id }, i) => {
    const w = object(object(from.workCfg)[id]);
    const or = WORK;
    plan.names[id] = words(names[id], `Adult ${i + 1}`);
    plan.workCfg[id] = {
      totalHours: number(w.totalHours, or.totalHours, 100),
      workDays: days(w.workDays, or.workDays),
      travelMins: number(w.travelMins, or.travelMins, 240),
      startTime: time(w.startTime, or.startTime),
      endTime: time(w.endTime, or.endTime),
      lunchStart: time(w.lunchStart, or.lunchStart),
      lunchDuration: number(w.lunchDuration, or.lunchDuration, 240),
    };
  });
  for (const k of kids) {
    const c = object(object(from.schoolCfg)[k.id]);
    plan.names[k.id] = words(names[k.id], k.label);
    plan.schoolCfg[k.id] = Object.fromEntries(
      Object.entries(ROUTINE).map(([key, or]) => [key, Array.isArray(or) ? days(c[key], or) : time(c[key], or)]),
    );
  }
  for (const { id } of people(plan))
    plan.grid[id] = Object.fromEntries(DAYS.map((d) => [d, readDay(object(object(from.grid)[id])[d])]));
  for (const { id } of people(plan)) {
    const saved = object(object(from.holidayGrid)[id]);
    plan.holidayGrid[id] = Object.fromEntries(
      DAYS.map((d) => [d, from.holidayGrid ? readDay(saved[d]) : schoolsOut(plan.grid[id][d])]),
    );
  }
  for (const h of Array.isArray(from.holidays) ? from.holidays : []) addHoliday(plan, object(h));
  const cal = object(from.calendar);
  plan.calendar.names = cal.names === true;
  if (Array.isArray(cal.people))
    plan.calendar.people = people(plan)
      .map((m) => m.id)
      .filter((id) => cal.people.includes(id));
  if (Array.isArray(cal.types))
    plan.calendar.types = Object.keys(TYPES).filter((t) => t !== 'free' && t !== 'sleeping' && cal.types.includes(t));
  for (const [key, color] of Object.entries(object(from.typeColors)))
    if (Object.hasOwn(TYPES, key) && hex(color)) plan.typeColors[key] = color;
  return plan;
}

/** The same plan, small enough to send on every change. */
const packGrid = (grid) =>
  Object.fromEntries(
    Object.entries(grid).map(([id, w]) => [
      id,
      Object.fromEntries(DAYS.map((d) => [d, blocks(w[d]).map((b) => [b.type, b.end - b.start])])),
    ]),
  );
export const pack = (plan) => ({ ...plan, grid: packGrid(plan.grid), holidayGrid: packGrid(plan.holidayGrid) });

// --- Changing plans. Each of these alters the plan it's given. ---

// Marks a stretch of time as something, on one or more days.
export function put(plan, id, onDays, start, end, type) {
  for (const d of onDays) plan.grid[id][d].fill(type, start, end);
}
// Takes some kinds of thing out of a day, leaving what's usual at that time.
function clear(day, types) {
  day.forEach((t, s) => {
    if (types.includes(t)) day[s] = usual(s);
  });
}

// A copy of a day without school or after-school club.
const schoolsOut = (day) => {
  const copy = [...day];
  clear(copy, ['school', 'afterschool']);
  return copy;
};
/** Starts the holiday week again as term time without school. */
export function copyTerm(plan) {
  for (const { id } of people(plan)) for (const d of DAYS) plan.holidayGrid[id][d] = schoolsOut(plan.grid[id][d]);
}

/** Fills an adult's working week. Returns a message if the times don't make sense. */
export function fillWork(plan, id) {
  const c = plan.workCfg[id];
  const [start, end, lunch] = [toSlot(c.startTime), toSlot(c.endTime), toSlot(c.lunchStart)];
  if (end <= start) return 'Work needs to end after it starts.';
  const travel = Math.ceil(c.travelMins / 15);
  for (const d of DAYS) {
    const day = plan.grid[id][d];
    clear(day, ['work', 'travel', 'lunch']); // so old hours don't linger
    if (!c.workDays.includes(d)) continue;
    day.fill('travel', Math.max(0, start - travel), start);
    day.fill('work', start, end);
    day.fill('travel', end, Math.min(SLOTS, end + travel));
    const from = Math.max(start, lunch);
    const to = Math.min(end, lunch + Math.round(c.lunchDuration / 15));
    if (to > from) day.fill('lunch', from, to);
  }
  return '';
}

// Fills a child's school week, or a baby's childcare. Returns a message if the times don't make sense.
export function fillRoutine(plan, id) {
  const c = plan.schoolCfg[id];
  const school = plan.kids.find((k) => k.id === id).type === 'child';
  const [start, end] = (school ? [c.startTime, c.endTime] : [c.childcareStart, c.childcareEnd]).map(toSlot);
  if (end <= start) return `${school ? 'School' : 'Childcare'} needs to end after it starts.`;
  for (const d of DAYS) {
    const day = plan.grid[id][d];
    clear(day, school ? ['school', 'afterschool'] : ['childcare']);
    if (!(school ? c.schoolDays : c.childcareDays).includes(d)) continue;
    day.fill(school ? 'school' : 'childcare', start, end);
    if (school && toSlot(c.afterschoolEnd) > end) day.fill('afterschool', end, toSlot(c.afterschoolEnd));
  }
  return '';
}

// What an adult can be doing that means they aren't around.
const AWAY = ['work', 'travel', 'lunch'];

/** Puts whichever adult is around in charge wherever a child is marked free. */
export function fillParenting(plan) {
  for (const d of DAYS) {
    for (let s = 0; s < SLOTS; s++) {
      const kids = plan.kids.filter((k) => plan.grid[k.id][d][s] === 'free');
      const around = plan.adults.filter((a) => ![...AWAY, 'sleeping'].includes(plan.grid[a.id][d][s]));
      if (!kids.length || !around.length) continue;
      const type = around.length > 1 ? 'wider_family' : 'parenting';
      for (const { id } of [...kids, ...around]) plan.grid[id][d][s] = type;
    }
  }
}

/**
 * Times a child has nobody: [{ id, day, start, end }].
 * Free or asleep needs an adult who isn't at work, travelling or on a lunch break.
 * "Parenting" is taken at its word unless every adult is at work, so a school run isn't flagged.
 */
export function gaps(plan) {
  const out = [];
  for (const day of DAYS) {
    const adults = plan.adults.map((a) => plan.grid[a.id][day]);
    for (const { id } of plan.kids) {
      let open = null;
      for (let s = 0; s < SLOTS; s++) {
        const type = plan.grid[id][day][s];
        const away = type === 'free' || type === 'sleeping' ? AWAY : type === 'parenting' ? ['work', 'lunch'] : [];
        if (adults.every((a) => away.includes(a[s]))) {
          if (open) open.end = s + 1;
          else out.push((open = { id, day, start: s, end: s + 1 }));
        } else open = null;
      }
    }
  }
  return out;
}

// How long someone's work, lunch and travel come to over the week, in quarter-hours, and what they're aiming for.
export function worked(plan, id) {
  const count = { work: 0, lunch: 0, travel: 0 };
  for (const d of DAYS) for (const t of plan.grid[id][d]) if (t in count) count[t]++;
  return { ...count, target: Math.round(plan.workCfg[id].totalHours * 4) };
}

const KINDS = { adult: 'Adult', baby: 'Baby', child: 'Child' };
/** Adds someone. Returns a message if there's no room. */
export function addPerson(plan, type) {
  const list = type === 'adult' ? plan.adults : plan.kids;
  if (list.length >= MOST[type === 'adult' ? 'adults' : 'kids'])
    return `That’s as many ${type === 'adult' ? 'adults' : 'children'} as the planner can hold.`;
  const id = `${type}_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  let label;
  for (let n = list.filter((m) => m.type === type).length + 1; !label || Object.values(plan.names).includes(label); n++)
    label = n > 1 ? `${KINDS[type]} ${n}` : KINDS[type];
  list.push(type === 'adult' ? { id, type } : { id, type, label });
  plan.names[id] = label;
  plan.grid[id] = blankWeek();
  plan.holidayGrid[id] = blankWeek();
  plan.calendar.people?.push(id);
  if (type === 'adult') plan.workCfg[id] = structuredClone(WORK);
  else plan.schoolCfg[id] = structuredClone(ROUTINE);
  return '';
}
/** Removes someone and their week. There's always at least one adult. */
export function removePerson(plan, id) {
  if (plan.adults.length === 1 && plan.adults[0].id === id) return 'The planner needs at least one adult.';
  plan.adults = plan.adults.filter((a) => a.id !== id);
  plan.kids = plan.kids.filter((k) => k.id !== id);
  for (const part of ['names', 'grid', 'holidayGrid', 'schoolCfg', 'workCfg']) delete plan[part][id];
  plan.calendar.people = plan.calendar.people?.filter((p) => p !== id) ?? null;
  return '';
}
// Starts everyone again with a blank week.
export function clearWeek(plan) {
  for (const { id } of people(plan)) plan.grid[id] = blankWeek();
}
