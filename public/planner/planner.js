// The week planner page. The rules live in plan.js and the server's side in src/worker/planner.js.
//
// How it hangs together:
//   - `plan` is the whole family's plan. Everything on the page is drawn from it.
//   - To change something, call change(). It keeps a copy for Undo, redraws the page and saves a moment later.
//   - render() draws the view on show: a day, the week, or Set up.
import * as P from './plan.js';
import { AREA, HOLIDAYS } from './holidays.js';

const $ = (id) => document.getElementById(id);
// Worked out from this file's own address, so the same file works in the family-planner repo.
const API = new URL('api/planner', import.meta.url).pathname;
let date = P.today(); // changes if the page is left open past midnight
const LONG = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

let plan;
// Which saved version this page started from. The server refuses a save based on an old one.
let version = 0;
let view = 'day';
let part = 'family'; // which part of Set up is open
let day = P.weekday(date);
let season = 'term'; // or 'holiday'
let token = null; // the secret part of the calendar's address
let who; // whose day is on show
let weekend = true;
let past = []; // for Undo
let edits = 0; // goes up with every change
let kept = 0; // the last change that's safely saved
let sending = false;
let keep = false; // ask for a backup before the next save
let timer;
let unsure = []; // plans that were sent but never answered: [{ text, edits }]
let warned = false; // whether the message on show is about saving

// Everything people typed goes in as text, never as HTML.
function el(tag, props = {}, ...inside) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...inside.filter((x) => x != null));
  return node;
}
// Small helpers for drawing: a type's colour, a stretch of time in words, a date in words.
const colour = (type) => plan.typeColors[type] ?? P.TYPES[type].color;
const span = (b) => `${P.say(b.start)} to ${P.say(b.end)}`;
/** The plan for the week on show, term time or holidays. */
const now = () => P.week(plan, season);
const long = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const readable = (d) => long.format(new Date(`${d}T00:00Z`));
const capital = (text) => text[0].toUpperCase() + text.slice(1);
const kindOf = (id) => P.people(plan).find((m) => m.id === id).type;

// --- Saving ---

// Messages: tell() is the main one at the top of the page, saved() the small one beside the title.
function tell(text, bad) {
  $('status').textContent = text;
  $('status').className = bad ? 'bad' : '';
}
// Whether it's saved, in the corner.
function saved(text, bad) {
  $('saved').textContent = text;
  $('saved').className = bad ? 'bad' : '';
}

// Talks to the server. Throws 'offline' if there's no sensible answer, which includes having been signed out.
async function ask(method, body, path = '') {
  let response, data;
  try {
    response = await fetch(`${API}${path}`, {
      method,
      body: body && JSON.stringify(body),
      headers: body ? { 'Content-Type': 'application/json' } : {},
    });
    data = await response.json();
  } catch {
    throw new Error('offline');
  }
  return { ok: response.ok, status: response.status, data };
}

// Saves in a little while, starting the wait again if there's another change, so a burst of taps is one save.
function later(ms) {
  clearTimeout(timer);
  timer = setTimeout(save, ms);
}

// Sends the plan if anything has changed. Three things can come back:
//   saved, or an earlier save had arrived after all: carry on
//   somebody else got there first (409): show theirs, and let Undo bring this one back
//   no answer, or an error: keep the change and keep trying
async function save() {
  if (sending || kept === edits) return;
  sending = true;
  const sent = edits;
  const packed = P.pack(plan);
  const text = JSON.stringify(packed);
  saved('Saving');
  try {
    const { ok, status, data } = await ask('PUT', { version, plan: packed, keep });
    const mine = status === 409 && unsure.find((u) => u.text === JSON.stringify(data.plan));
    if (ok || mine) {
      // `mine`: an earlier save did arrive and only its reply was lost, so carry on from there.
      version = data.version;
      kept = mine ? mine.edits : sent;
      unsure = [];
      if (kept === edits) {
        keep = false;
        saved('Saved');
      }
    } else if (status === 409) {
      const before = JSON.stringify(plan);
      take(data);
      past = [before];
      $('undo').disabled = false;
      keep = true; // if they do undo, the version being replaced is backed up first
      tell(
        `${data.error} You’re now looking at that version. Make your last change again, or tap Undo to go back to yours and replace theirs.`,
        true,
      );
      $('status').scrollIntoView({ block: 'center' });
    } else throw new Error(data.error);
  } catch (error) {
    if (error.message === 'offline' && !unsure.some((u) => u.text === text)) unsure.push({ text, edits: sent });
    warned = true;
    saved('Not saved yet', true);
    tell(
      error.message === 'offline'
        ? 'Your last change hasn’t been saved. Keep this page open and it’ll keep trying. If it goes on, reload to sign in again.'
        : error.message,
      true,
    );
    sending = false;
    later(8000);
    return;
  }
  sending = false;
  if (kept !== edits) later(300);
  else if (warned) {
    warned = false;
    if ($('status').className === 'bad') tell('');
  }
}

// Swaps in a plan from the server.
function take(data) {
  plan = P.read(data.plan);
  version = data.version;
  kept = edits;
  keep = false;
  past = [];
  unsure = [];
  warned = false;
  saved('Saved');
  render();
}

/** Makes a change that can be undone. `alter` may return a message to refuse it. */
function change(alter, { quiet = false, backup = false } = {}) {
  const before = JSON.stringify(plan);
  const problem = alter(plan);
  if (problem) return problem;
  if (JSON.stringify(plan) === before) return '';
  past.push(before);
  past = past.slice(-30);
  edits++;
  keep ||= backup;
  later(800);
  if (quiet) {
    $('undo').disabled = false;
    drawSeason();
    drawGaps();
  } else render();
  return '';
}

$('undo').addEventListener('click', () => {
  plan = JSON.parse(past.pop());
  edits++;
  later(800);
  render();
});
// Warns before closing the page with something unsaved.
addEventListener('beforeunload', (e) => {
  if (plan && kept !== edits) e.preventDefault();
});
// Leaving the page saves straight away. Coming back to it fetches anything the family has changed since,
// unless it's on Set up, where someone may be halfway through typing.
document.addEventListener('visibilitychange', async () => {
  if (!plan) return;
  if (document.hidden) return void save();
  if (P.today() !== date) {
    // Left open overnight: move on to today, unless they'd gone to look at another day.
    if (day === P.weekday(date)) day = P.weekday(P.today());
    date = P.today();
    render();
  }
  if (kept !== edits || sending || view === 'setup') return;
  try {
    const { ok, data } = await ask('GET');
    if (ok && data.version > version && kept === edits && !sending) take(data);
  } catch {} // it'll be caught by the next save
});

// --- Drawing ---

/** The part of the day worth showing: 6am to 10pm, or wider if something's on. */
function shown() {
  let [from, to] = [24, 88];
  for (const { id } of P.people(plan))
    for (const d of P.DAYS)
      for (const b of P.blocks(now().grid[id][d])) {
        if (b.type === 'sleeping' || b.type === 'free') continue;
        from = Math.min(from, b.start);
        to = Math.max(to, b.end);
      }
  return [Math.floor(from / 4) * 4, Math.ceil(to / 4) * 4];
}
// Positions something along a day, as a share of the hours being shown.
function place(node, b, [from, to]) {
  node.style.left = `${((Math.max(b.start, from) - from) / (to - from)) * 100}%`;
  node.style.width = `${((Math.min(b.end, to) - Math.max(b.start, from)) / (to - from)) * 100}%`;
  return node;
}
// The times along the top of a chart.
function hourMarks(range) {
  const marks = el('div', { className: 'hours', 'aria-hidden': 'true' });
  const step = Math.ceil((range[1] - range[0]) / 4 / 4) * 4;
  for (let s = range[0]; s <= range[1]; s += step) {
    const mark = el('span', { textContent: P.say(s) });
    mark.style.left = `${((s - range[0]) / (range[1] - range[0])) * 100}%`;
    marks.append(mark);
  }
  return marks;
}
// One person's day as a strip of colours, with gaps striped over it. `tall` ones, on the Day view, can be tapped.
function track(id, d, range, holes, tall) {
  const node = el('div', { className: 'track' });
  for (const b of P.blocks(now().grid[id][d])) {
    if (b.end <= range[0] || b.start >= range[1]) continue;
    const label = P.TYPES[b.type].label;
    const piece = tall
      ? el('button', {
          type: 'button',
          textContent:
            (Math.min(b.end, range[1]) - Math.max(b.start, range[0])) / (range[1] - range[0]) > 0.11 ? label : '',
          title: `${label}, ${span(b)}`,
          'aria-label': `${plan.names[id]}: ${label}, ${span(b)}. Change`,
        })
      : el('span');
    piece.style.setProperty('--c', colour(b.type));
    if (tall)
      piece.addEventListener('click', () => {
        if (!node.dragged) edit(id, b);
      });
    node.append(place(piece, b, range));
  }
  for (const g of holes)
    if (g.id === id && g.day === d) node.append(place(el('span', { className: 'hole' }), g, range));
  if (tall) dragging(node, id, range);
  return node;
}

/** With a mouse, drag across someone's day to choose a stretch of time. Touch scrolls as normal. */
function dragging(node, id, range) {
  // Which quarter-hour the mouse is over.
  const at = (e) => {
    const box = node.getBoundingClientRect();
    return Math.max(
      range[0],
      Math.min(range[1], range[0] + ((e.clientX - box.left) / box.width) * (range[1] - range[0])),
    );
  };
  node.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button) return;
    const first = at(e);
    const box = el('span', { className: 'drag' });
    const chosen = (m) => ({ start: Math.floor(Math.min(first, at(m))), end: Math.ceil(Math.max(first, at(m))) });
    node.dragged = false;
    const move = (m) => {
      if (Math.abs(m.clientX - e.clientX) < 5 && !node.dragged) return;
      if (!node.dragged) {
        node.dragged = true;
        node.append(box);
      }
      place(box, chosen(m), range);
    };
    const up = (m) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      if (!node.dragged) return;
      setTimeout(() => edit(id, { ...chosen(m), type: null }));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
}

// The Term time / Holidays switch, with a dot on whichever has gaps, and a line saying which applies today.
function drawSeason() {
  const missing = (s) => P.gaps(P.week(plan, s)).length > 0;
  $('seasons').replaceChildren(
    ...pick(
      ['term', 'holiday'],
      season,
      (s) => (s === 'term' ? 'Term time' : 'Holidays'),
      (s) => {
        season = s;
        tell('');
        render();
        $('seasons').querySelector('[aria-pressed="true"]').focus();
      },
      missing,
    ),
  );
  for (const b of $('seasons').children) if (b.className) b.setAttribute('aria-label', `${b.textContent}, has gaps`);
  const on = P.holidayOn(plan, date);
  const next = plan.holidays.find((h) => h.start > date);
  $('when').textContent = on
    ? `On now: ${on.name}${on.end > date ? `, until ${readable(on.end)}` : ''}.`
    : next
      ? `It’s term time. Next is ${next.name}, from ${readable(next.start)}.`
      : 'No holiday dates yet. Add them in Set up.';
}

const copyButton = () =>
  el('button', {
    type: 'button',
    className: 'button key',
    textContent: 'Copy term time without school',
    onclick: () => {
      change(P.copyTerm, { backup: true });
      tell('Copied term time, without school. Change anything that’s different in the holidays.');
    },
  });

// The box at the top listing the times when nobody has a child.
function drawGaps() {
  const holes = P.gaps(now());
  const box = $('gaps');
  // In Set up, gaps only matter while filling in weeks.
  if (view === 'setup' && part !== 'weeks') {
    box.hidden = true;
    return;
  }
  box.className = holes.length ? '' : 'clear';
  if (season === 'holiday' && P.empty(now()) && !P.empty(plan)) {
    box.hidden = false;
    box.className = 'clear';
    return void box.replaceChildren(
      el('p', { textContent: 'The holiday week is empty.' }),
      el('p', {
        className: 'more',
        textContent:
          'Your usual week is safe under Term time. Until this one’s filled in, your calendar has nothing in it on holiday dates.',
      }),
      copyButton(),
    );
  }
  box.hidden = !plan.kids.length;
  if (!holes.length)
    return void box.replaceChildren(el('p', { textContent: 'No gaps. Someone’s got the children all week.' }));
  // Tapping a gap opens it in the form, ready to fill.
  const go = (g) => {
    view = 'day';
    day = g.day;
    who = g.id;
    render();
    edit(g.id, { ...g, type: null });
  };
  // The same gap on several days is one line, which opens the first of them.
  const alike = [];
  for (const g of holes) {
    const same = alike.find(([x]) => x.id === g.id && x.start === g.start && x.end === g.end);
    if (same) same.push(g);
    else alike.push([g]);
  }
  const items = alike.map((same) =>
    el(
      'li',
      {},
      el('button', {
        type: 'button',
        textContent: `${same.length > 1 ? capital(P.dayList(same.map((g) => g.day))) : LONG[same[0].day]}, ${span(same[0])}: nobody has ${plan.names[same[0].id]}`,
        onclick: () => go(same[0]),
      }),
    ),
  );
  const rest = items.splice(4);
  const list = el('ul', {}, ...items);
  if (rest.length) {
    const more = el(
      'li',
      {},
      el('button', {
        type: 'button',
        textContent: `Show ${rest.length} more`,
        onclick: () => {
          more.replaceWith(...rest);
          rest[0].firstChild.focus();
        },
      }),
    );
    list.append(more);
  }
  box.replaceChildren(
    el('p', {
      textContent:
        holes.length === 1
          ? `There’s 1 gap in the ${season === 'term' ? 'term-time' : 'holiday'} week.`
          : `There are ${holes.length} gaps in the ${season === 'term' ? 'term-time' : 'holiday'} week.`,
    }),
    list,
  );
}

// A row of buttons where one is chosen. `flag` puts a dot on some of them.
function pick(list, chosen, label, choose, flag = () => false) {
  return list.map((x) =>
    el('button', {
      type: 'button',
      textContent: label(x),
      'aria-pressed': String(x === chosen),
      className: flag(x) ? 'gap' : '',
      onclick: () => choose(x),
    }),
  );
}

// The Day view: everyone's strip for one day, then one person's day as a list, then the form.
function drawDay() {
  const holes = P.gaps(now());
  const range = shown();
  $('days').replaceChildren(
    ...pick(
      P.DAYS,
      day,
      (d) => d,
      (d) => {
        day = d;
        render();
        $('days').querySelector('[aria-pressed="true"]').focus();
      },
      (d) => holes.some((g) => g.day === d),
    ),
  );
  for (const b of $('days').children)
    b.setAttribute('aria-label', LONG[b.textContent] + (b.className ? ', has a gap' : ''));
  $('chart').replaceChildren(
    hourMarks(range),
    ...P.people(plan).map(({ id }) =>
      el('div', { className: 'line' }, el('b', { textContent: plan.names[id] }), track(id, day, range, holes, true)),
    ),
  );
  const ids = P.people(plan).map((m) => m.id);
  $('who').replaceChildren(
    ...pick(
      ids,
      who,
      (id) => plan.names[id],
      (id) => {
        who = id;
        render();
        $('who').querySelector('[aria-pressed="true"]').focus();
      },
    ),
  );
  $('whose').textContent = `${plan.names[who]}, ${LONG[day]}${season === 'holiday' ? ' in the holidays' : ''}`;
  $('blocks').replaceChildren(
    ...P.blocks(now().grid[who][day]).map((b) => {
      const dot = el('i');
      dot.style.setProperty('--c', colour(b.type));
      return el(
        'li',
        {},
        el(
          'button',
          { type: 'button', onclick: () => edit(who, b) },
          dot,
          el('span', { textContent: span(b) }),
          el('b', { textContent: P.TYPES[b.type].label }),
        ),
      );
    }),
  );
  form();
}

// Fills in the form under the day. With no `b`, it keeps the times that were there.
function form(b) {
  const types = P.TYPES_FOR[kindOf(who)];
  const before = b?.type ?? $('type').value;
  $('type').replaceChildren(...types.map((t) => el('option', { value: t, textContent: P.TYPES[t].label })));
  $('type').value = types.includes(before) ? before : types[0];
  if (b || !$('from').value) {
    $('from').value = P.toTime(b?.start ?? 36);
    $('to').value = P.toTime(b?.end ?? 48);
  }
  $('on').replaceChildren(
    ...P.DAYS.map((d) =>
      el(
        'label',
        {},
        el('input', { type: 'checkbox', value: d, checked: d === day, 'aria-label': LONG[d] }),
        el('span', { textContent: d }),
      ),
    ),
  );
  $('edit-title').textContent = `Set a time for ${plan.names[who]}`;
  $('edit-problem').textContent = '';
  $('edit-problem').className = 'problem';
}
// Opens the form for a stretch of someone's day. For a gap, it also ticks the other days with the same one.
function edit(id, b) {
  who = id;
  drawDay();
  form(b);
  for (const x of $('on').querySelectorAll('input'))
    x.checked =
      x.value === day ||
      (b.id && P.gaps(now()).some((g) => g.day === x.value && g.id === id && g.start === b.start && g.end === b.end));
  $('edit').scrollIntoView({ block: 'nearest' });
  $('edit-title').focus({ preventScroll: true });
}
// Set this time.
$('edit').addEventListener('submit', (e) => {
  e.preventDefault();
  const on = [...$('on').querySelectorAll(':checked')].map((x) => x.value);
  const [from, to] = [$('from').value, $('to').value];
  const start = from && P.toSlot(from);
  const end = to && (P.toSlot(to) || P.SLOTS); // midnight means the end of the day
  const type = $('type').value;
  const problem =
    !from || !to
      ? 'Add a start and an end time.'
      : end <= start
        ? 'The end needs to be after the start.'
        : !on.length
          ? 'Pick at least one day.'
          : '';
  if (problem) {
    $('edit-problem').textContent = problem;
    $('edit-problem').className = 'problem';
    return;
  }
  change((p) => P.put(P.week(p, season), who, on, start, end, type));
  // Said next to the button, because the top of the page is out of sight on a phone.
  $('edit-problem').className = 'done';
  $('edit-problem').textContent =
    `Done. ${plan.names[who]}: ${P.TYPES[type].label}, ${span({ start, end })}, ${P.dayList(on)}.`;
});

// The Week view: seven strips for each person, with adults' hours added up.
function drawWeek() {
  const holes = P.gaps(now());
  const range = shown();
  const parts = [
    el(
      'div',
      { className: 'row' },
      el('button', {
        type: 'button',
        className: 'button plain',
        textContent: weekend ? 'Hide the weekend' : 'Show the weekend',
        onclick: () => {
          weekend = !weekend;
          drawWeek();
          $('week').querySelector('button').focus();
        },
      }),
    ),
  ];
  for (const { id, type } of P.people(plan)) {
    const strip = el('div', { className: 'strip' }, el('h2', { textContent: plan.names[id] }));
    if (type === 'adult') {
      const w = P.worked(now(), id);
      const short = w.target - w.work;
      strip.append(
        el('p', {
          textContent: `${P.hours(w.work)} of work planned, ${short > 0 ? `${P.hours(short)} short of` : short < 0 ? `${P.hours(-short)} over` : 'exactly'} the ${P.hours(w.target)} target. Travel ${P.hours(w.travel)}, lunch ${P.hours(w.lunch)}.`,
        }),
      );
    }
    strip.append(hourMarks(range));
    for (const d of weekend ? P.DAYS : P.DAYS.slice(0, 5)) {
      strip.append(
        el(
          'div',
          { className: 'line' },
          el('button', {
            type: 'button',
            className: 'name',
            textContent: d,
            'aria-label': `${plan.names[id]}, ${LONG[d]}`,
            onclick: () => {
              view = 'day';
              day = d;
              who = id;
              render();
              $('whose').scrollIntoView({ block: 'center' });
            },
          }),
          track(id, d, range, holes, false),
        ),
      );
    }
    parts.push(strip);
  }
  const used = Object.keys(P.TYPES).filter((t) =>
    P.people(plan).some(({ id }) => P.DAYS.some((d) => now().grid[id][d].includes(t))),
  );
  parts.push(
    el(
      'div',
      { className: 'key-list' },
      ...used.map((t) => {
        const dot = el('i');
        dot.style.setProperty('--c', colour(t));
        return el('label', {}, dot, P.TYPES[t].label);
      }),
    ),
  );
  $('week').replaceChildren(...parts);
}

// --- Setting up ---

let made = 0;
// The boxes used in Set up. `cfg` is a function that returns the settings being changed, rather than the settings
// themselves, because Undo and saving can swap the whole plan for another copy.
function field(label, props) {
  const id = `f${made++}`;
  return el(
    'div',
    { className: 'field' },
    el('label', { htmlFor: id, textContent: label }),
    el('input', { id, ...props }),
  );
}
const timeField = (label, cfg, key) =>
  field(label, {
    type: 'time',
    step: 900,
    value: cfg()[key],
    onchange: (e) => {
      if (e.target.value)
        change(
          () => {
            cfg()[key] = e.target.value;
          },
          { quiet: true },
        );
    },
  });
const numberField = (label, cfg, key, max, step) =>
  field(label, {
    type: 'number',
    min: 0,
    max,
    step,
    inputMode: 'decimal',
    value: cfg()[key],
    onchange: (e) => {
      const n = Math.min(max, Math.max(0, parseFloat(e.target.value) || 0));
      e.target.value = n;
      change(
        () => {
          cfg()[key] = n;
        },
        { quiet: true },
      );
    },
  });
const dayTicks = (label, cfg, key) =>
  el(
    'fieldset',
    {},
    el('legend', { textContent: label }),
    el(
      'div',
      { className: 'ticks week' },
      ...P.DAYS.map((d) =>
        el(
          'label',
          {},
          el('input', {
            type: 'checkbox',
            checked: cfg()[key].includes(d),
            'aria-label': LONG[d],
            onchange: (e) =>
              change(
                () => {
                  cfg()[key] = P.DAYS.filter((x) => (x === d ? e.target.checked : cfg()[key].includes(x)));
                },
                { quiet: true },
              ),
          }),
          el('span', { textContent: d }),
        ),
      ),
    ),
  );

// A button that fills in a week, with room beside it to say why it couldn't.
function fillButton(text, fill, done) {
  const problem = el('p', { className: 'problem', role: 'alert' });
  return [
    problem,
    el('button', {
      type: 'button',
      className: 'button key',
      textContent: text,
      onclick: () => {
        const why = change(fill, { quiet: true });
        problem.textContent = why;
        if (!why) tell(done);
      },
    }),
  ];
}

const moment = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

// Set up: going back to an earlier version.
function earlierCard() {
  const problem = el('p', { className: 'problem', role: 'alert' });
  const list = el('ul', { className: 'dates' });
  const get = async (path) => {
    problem.textContent = '';
    try {
      const { ok, data } = await ask('GET', undefined, `/backups${path}`);
      if (!ok) throw new Error(data.error);
      return data;
    } catch (error) {
      problem.textContent = error.message === 'offline' ? 'That didn’t load. Try again in a minute.' : error.message;
    }
  };
  const back = async (b, when) => {
    await save(); // so the plan as it is now can be kept too
    const found = await get(`?version=${b.version}`);
    if (!found) return;
    change(
      () => {
        plan = P.read(found.plan);
      },
      { backup: true },
    );
    tell(`This is the plan from ${when}. If it’s not the right one, tap Undo.`);
    $('status').scrollIntoView({ block: 'center' });
  };
  const show = el('button', {
    type: 'button',
    className: 'button key',
    textContent: 'Show earlier versions',
    onclick: async () => {
      const found = await get('');
      if (!found) return;
      show.remove();
      list.replaceChildren(
        ...found.backups.map((b) => {
          const when = moment.format(b.updated);
          return el(
            'li',
            {},
            el('span', { textContent: when }),
            el('button', {
              type: 'button',
              className: 'button plain',
              textContent: 'Go back',
              'aria-label': `Go back to ${when}`,
              onclick: () => back(b, when),
            }),
          );
        }),
      );
      if (!found.backups.length)
        problem.textContent = 'There aren’t any yet. The first is kept the next time the plan changes.';
    },
  });
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Earlier versions' }),
    el('p', {
      textContent:
        'If something goes wrong, you can go back. The planner keeps the last 30 versions, up to one every 10 minutes while it’s being changed.',
    }),
    list,
    problem,
    show,
  );
}

// Tick boxes under a heading. Each is [label, whether it's ticked, what to do with the answer].
function tickSet(legend, ticks) {
  return el(
    'fieldset',
    {},
    el('legend', { textContent: legend }),
    el(
      'div',
      { className: 'ticks' },
      ...ticks.map(([label, checked, set]) =>
        el(
          'label',
          {},
          el('input', {
            type: 'checkbox',
            checked,
            onchange: (e) => change(() => void set(e.target.checked), { quiet: true }),
          }),
          el('span', { textContent: label }),
        ),
      ),
    ),
  );
}

// One calendar's name with its two buttons. `end` is what comes after the secret in its address.
function calendarLink(name, end) {
  const address = `${location.host}/calendar/${token}${end}.ics`;
  return el(
    'div',
    { className: 'link' },
    el('b', { textContent: name }),
    el('a', {
      className: 'button key',
      href: `webcal://${address}`,
      textContent: 'Add',
      'aria-label': `Add ${name} to Apple Calendar`,
    }),
    el('button', {
      type: 'button',
      className: 'button plain',
      textContent: 'Copy link',
      'aria-label': `Copy the link for ${name}`,
      onclick: async (e) => {
        try {
          await navigator.clipboard.writeText(`https://${address}`);
          e.target.textContent = 'Copied';
        } catch {
          prompt('Copy this link', `https://${address}`);
        }
      },
    }),
  );
}

// What goes into the calendars. These are part of the plan, so they're the same for everyone.
const shownKinds = Object.keys(P.TYPES).filter((x) => x !== 'free' && x !== 'sleeping');
const kindsToShow = () =>
  tickSet(
    'What to show',
    shownKinds.map((x) => [
      P.TYPES[x].label,
      plan.calendar.types.includes(x),
      (on) => {
        plan.calendar.types = shownKinds.filter((y) => (y === x ? on : plan.calendar.types.includes(y)));
      },
    ]),
  );
const namesToShow = () =>
  tickSet('Names', [
    [
      'Use full names, not initials',
      plan.calendar.names,
      (on) => {
        plan.calendar.names = on;
      },
    ],
  ]);
// Only for the calendar with everyone in it. `people` is null until somebody's been left out.
function peopleToShow() {
  const ids = P.people(plan).map((m) => m.id);
  const chosen = () => plan.calendar.people ?? ids;
  return tickSet(
    'Who to show',
    ids.map((id) => [
      plan.names[id],
      chosen().includes(id),
      (on) => {
        plan.calendar.people = ids.filter((x) => (x === id ? on : chosen().includes(x)));
      },
    ]),
  );
}

/** Links to subscribe to, one for each person. They work without signing in, so the shared token is a secret. */
function calendarCard() {
  // Kept, so that making or removing the links only redraws this card.
  const card = el('div', { className: 'card' });
  const problem = el('p', { className: 'problem', role: 'alert' });
  // POST makes new links, DELETE turns them off.
  const call = async (method) => {
    problem.textContent = '';
    try {
      if (method === 'POST' && version === 0) {
        edits++;
        await save();
      } // the calendar needs a saved plan
      const { ok, data } = await ask(method, undefined, '/link');
      if (!ok) throw new Error(data.error);
      token = data.token;
      draw();
    } catch (error) {
      problem.textContent =
        error.message === 'offline' ? 'That didn’t go through. Try again in a minute.' : error.message;
    }
  };
  // Draws the card: just a button until there are links, then everything else.
  function draw() {
    card.replaceChildren(
      el('h3', { textContent: 'In your calendar' }),
      el('p', {
        textContent:
          'Shows the plan in Apple or Google Calendar, using your holiday dates. Changes here appear there by themselves, though it can take a few hours.',
      }),
      ...(token
        ? withLinks()
        : [
            problem,
            el('button', {
              type: 'button',
              className: 'button key',
              textContent: 'Make the calendar links',
              onclick: () => call('POST'),
            }),
          ]),
    );
  }
  const withLinks = () => [
    el(
      'div',
      { className: 'links' },
      ...P.people(plan).map(({ id }) => calendarLink(plan.names[id], `/${id}`)),
      calendarLink('School holidays', '/holidays'),
    ),
    el('p', {
      textContent:
        'On an iPhone, iPad or Mac, tap Add for each one you want. To choose its colour, open the Calendar app, tap Calendars, then the ⓘ next to its name.',
    }),
    el('p', {
      textContent:
        'For Google Calendar, copy the link. Then on a computer, choose Other calendars, From URL, and paste it.',
    }),
    kindsToShow(),
    namesToShow(),
    el(
      'details',
      {},
      el('summary', { textContent: 'Everyone in one calendar' }),
      el('p', { textContent: 'This puts everything together, in a single colour.' }),
      calendarLink('Week planner', ''),
      peopleToShow(),
    ),
    el('p', {
      textContent:
        'Anyone with one of these links can see the whole week without signing in, so only share them with family. If one gets out, make new ones and the old ones stop working.',
    }),
    problem,
    el(
      'div',
      { className: 'row' },
      el('button', {
        type: 'button',
        className: 'button plain',
        textContent: 'Make new links',
        onclick: () => {
          if (confirm('Make new links? Everyone using the old ones will need to add the new ones.')) call('POST');
        },
      }),
      el('button', {
        type: 'button',
        className: 'button plain',
        textContent: 'Turn off the links',
        onclick: () => {
          if (confirm('Turn off the links? The plan will stop updating in everyone’s calendars.')) call('DELETE');
        },
      }),
    ),
  ];
  draw();
  return card;
}

// --- Set up: one function for each card ---

// Everyone's names, and adding or removing people.
function familyCard() {
  const names = P.people(plan).map(({ id, type }) =>
    el(
      'div',
      { className: 'person' },
      field(type === 'adult' ? 'Adult' : type === 'baby' ? 'Baby' : 'Child', {
        value: plan.names[id],
        maxLength: 40,
        autocomplete: 'off',
        onchange: (e) => {
          const name = e.target.value.trim();
          if (name) {
            change(
              (p) => {
                p.names[id] = name;
              },
              { quiet: true },
            );
            redrawSoon();
          } else e.target.value = plan.names[id];
        },
      }),
      type === 'adult' && plan.adults.length === 1
        ? null
        : el('button', {
            type: 'button',
            className: 'button plain',
            textContent: 'Remove',
            'aria-label': `Remove ${plan.names[id]}`,
            onclick: () => {
              if (confirm(`Remove ${plan.names[id]} and their week? You can undo this until you close the page.`))
                change((p) => P.removePerson(p, id), { backup: true });
            },
          }),
    ),
  );
  const add = (type, text) =>
    el('button', {
      type: 'button',
      className: 'button plain',
      textContent: text,
      onclick: () => {
        const why = change((p) => P.addPerson(p, type));
        if (why) tell(why, true);
      },
    });

  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Who’s in the family' }),
    ...names,
    el(
      'div',
      { className: 'row' },
      add('adult', 'Add an adult'),
      add('child', 'Add a child'),
      add('baby', 'Add a baby'),
    ),
  );
}

// The form for adding a holiday, and the council's dates that aren't in yet.
function datesCard() {
  const added = {
    name: field('What', { maxLength: 40, placeholder: 'February half-term', autocomplete: 'off' }),
    start: field('First day', { type: 'date' }),
    end: field('Last day', { type: 'date' }),
  };
  const value = (k) => added[k].querySelector('input').value;
  const dateProblem = el('p', { className: 'problem', role: 'alert' });
  const council = P.missing(plan, HOLIDAYS, date);
  const gone = plan.holidays.filter((h) => h.end < date).length;
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Holiday dates' }),
    el('p', {
      textContent:
        'On these dates the planner uses the Holidays week. For a single day off, such as a training day, use the same date twice.',
    }),
    ...(council.length
      ? [
          el('p', {
            textContent: `You can start with the council’s dates for ${AREA}. Academies and some other schools set their own, so check them against your school’s. Training days aren’t included.`,
          }),
          el('button', {
            type: 'button',
            className: 'button key',
            textContent: `Add ${AREA} school dates`,
            onclick: () => {
              change((p) => {
                for (const h of council) P.addHoliday(p, h);
              });
              tell(
                `Added ${council.length} ${council.length === 1 ? 'date' : 'dates'}. Check them against your school’s.`,
              );
            },
          }),
        ]
      : []),
    el(
      'ul',
      { className: 'dates' },
      ...plan.holidays.map((h) =>
        el(
          'li',
          {},
          el(
            'span',
            {},
            el('b', { textContent: h.name }),
            ` ${readable(h.start)}${h.end > h.start ? ` to ${readable(h.end)}` : ''} ${h.end.slice(0, 4)}`,
          ),
          el('button', {
            type: 'button',
            className: 'button plain',
            textContent: 'Remove',
            'aria-label': `Remove ${h.name}, ${readable(h.start)}`,
            onclick: () =>
              change((p) => {
                p.holidays = p.holidays.filter((x) => x.start !== h.start || x.end !== h.end || x.name !== h.name);
              }),
          }),
        ),
      ),
    ),
    el('div', { className: 'fields' }, added.name, added.start, added.end),
    dateProblem,
    el(
      'div',
      { className: 'row' },
      el('button', {
        type: 'button',
        className: 'button key',
        textContent: 'Add these dates',
        onclick: () => {
          const why = change((p) => P.addHoliday(p, { name: value('name'), start: value('start'), end: value('end') }));
          if (why) dateProblem.textContent = why;
          else tell('Added those dates.');
        },
      }),
      gone
        ? el('button', {
            type: 'button',
            className: 'button plain',
            textContent: 'Clear past dates',
            onclick: () =>
              change((p) => {
                p.holidays = p.holidays.filter((h) => h.end >= date);
              }),
          })
        : null,
    ),
  );
}

// Only in the holidays: a head start on that week.
function holidayWeekCard() {
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Holiday week' }),
    el('p', {
      textContent:
        'Everything you fill in here is for the holidays only. You can start from your term-time week with school taken out.',
    }),
    copyButton(),
  );
}

// One person's usual hours, with a button that fills their week from them.
function hoursCard(id) {
  return kindOf(id) === 'adult' ? workCard(id) : routineCard(id);
}
// Working hours for an adult.
function workCard(id) {
  const cfg = () => plan.workCfg[id];
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: `${plan.names[id]}’s work` }),
    el(
      'div',
      { className: 'fields' },
      timeField('Starts', cfg, 'startTime'),
      timeField('Ends', cfg, 'endTime'),
      timeField('Lunch', cfg, 'lunchStart'),
      numberField('Lunch, minutes', cfg, 'lunchDuration', 240, 15),
      numberField('Travel each way, minutes', cfg, 'travelMins', 240, 15),
      numberField('Hours a week', cfg, 'totalHours', 100, 0.5),
    ),
    dayTicks('Working days', cfg, 'workDays'),
    ...fillButton(
      `Fill in ${plan.names[id]}’s week`,
      (p) => P.fillWork(P.week(p, season), id),
      `Filled in ${plan.names[id]}’s work for the ${season === 'term' ? 'term-time' : 'holiday'} week.`,
    ),
  );
}
// School for a child, or childcare for a baby.
function routineCard(id) {
  const cfg = () => plan.schoolCfg[id];
  const school = kindOf(id) === 'child';
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: `${plan.names[id]}’s ${school ? 'school' : 'childcare'}` }),
    el(
      'div',
      { className: 'fields' },
      ...(school
        ? [
            timeField('Starts', cfg, 'startTime'),
            timeField('Ends', cfg, 'endTime'),
            timeField('After-school club until', cfg, 'afterschoolEnd'),
          ]
        : [timeField('Starts', cfg, 'childcareStart'), timeField('Ends', cfg, 'childcareEnd')]),
    ),
    dayTicks('Days', cfg, school ? 'schoolDays' : 'childcareDays'),
    ...(school && season === 'holiday'
      ? [el('p', { textContent: 'There’s no school in the holiday week. Switch to Term time to fill this in.' })]
      : fillButton(
          `Fill in ${plan.names[id]}’s week`,
          (p) => P.fillRoutine(P.week(p, season), id),
          `Filled in ${plan.names[id]}’s week.`,
        )),
  );
}

// The last step in filling a week.
function parentingCard() {
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Who has the children' }),
    el('p', {
      textContent:
        'Fill in work and school first. This then finds every time a child is marked free and puts whoever’s around in charge.',
    }),
    ...fillButton(
      'Fill in parenting',
      (p) => P.fillParenting(P.week(p, season)),
      'Filled in who has the children. Check the gaps for anything left over.',
    ),
  );
}

// The family's own colour for each activity.
function coloursCard() {
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Colours' }),
    el(
      'div',
      { className: 'key-list' },
      ...Object.entries(P.TYPES).map(([t, { label }]) =>
        el(
          'label',
          {},
          el('input', {
            type: 'color',
            value: colour(t),
            onchange: (e) =>
              change(
                (p) => {
                  p.typeColors[t] = e.target.value;
                },
                { quiet: true },
              ),
          }),
          label,
        ),
      ),
    ),
    el('button', {
      type: 'button',
      className: 'button plain',
      textContent: 'Back to the usual colours',
      onclick: () =>
        change((p) => {
          p.typeColors = {};
        }),
    }),
  );
}

// Bringing in a plan from a file, and saving this one to the device.
function copiesCard() {
  const file = el('input', {
    type: 'file',
    id: 'file',
    className: 'picker',
    accept: '.json,application/json',
    onchange: async (e) => {
      const chosen = e.target.files[0];
      e.target.value = '';
      if (!chosen) return;
      try {
        const data = JSON.parse(await chosen.text());
        if (!data?.grid || !Array.isArray(data.kids)) throw new Error();
        change(
          () => {
            plan = P.read(data);
          },
          { backup: true },
        );
        tell('Brought in that plan. If it’s not the right one, tap Undo.');
      } catch {
        tell('That file isn’t a plan this page can read.', true);
      }
      $('status').scrollIntoView({ block: 'center' });
    },
  });
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(P.pack(plan), null, 1)], { type: 'application/json' }));
    el('a', { href: url, download: 'week-plan.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Copies' }),
    el('p', {
      textContent: 'The plan saves itself for everyone in the family. You can also keep a copy, or bring one in.',
    }),
    el(
      'div',
      { className: 'row' },
      el('button', { type: 'button', className: 'button key', textContent: 'Download a copy', onclick: download }),
      file,
      el('label', { className: 'button key', htmlFor: 'file', textContent: 'Bring in a copy' }),
    ),
  );
}

// Clears the week on show, after checking.
function startAgainCard() {
  return el(
    'div',
    { className: 'card' },
    el('h3', { textContent: 'Start the week again' }),
    el('p', {
      textContent:
        'Clears everyone’s ' +
        (season === 'term' ? 'term-time' : 'holiday') +
        ' week back to sleeping and free. Names, dates and set-up stay.',
    }),
    el('button', {
      type: 'button',
      className: 'button plain',
      textContent: 'Clear the week',
      onclick: () => {
        if (
          confirm(
            'Clear everyone’s ' +
              (season === 'term' ? 'term-time' : 'holiday') +
              ' week? You can undo this until you close the page.',
          )
        ) {
          change((p) => P.clearWeek(P.week(p, season)), { backup: true });
          tell('Cleared the week.');
        }
      },
    }),
  );
}

/** The parts of Set up, in the order a new family would fill them in. Each lists its cards. */
const PARTS = {
  family: { name: 'Family', cards: () => [familyCard()] },
  dates: { name: 'Dates', cards: () => [datesCard()] },
  weeks: {
    name: 'Weeks',
    cards: () => [
      // While that week is empty, the box above already offers this.
      ...(season === 'holiday' && !P.empty(now()) ? [holidayWeekCard()] : []),
      el(
        'div',
        { className: 'picks', role: 'group', 'aria-label': 'Whose hours' },
        ...pick(
          P.people(plan).map((m) => m.id),
          who,
          (id) => plan.names[id],
          (id) => {
            who = id;
            render();
          },
        ),
      ),
      hoursCard(who),
      parentingCard(),
      startAgainCard(),
    ],
  },
  calendar: { name: 'Calendar', cards: () => [calendarCard()] },
  more: { name: 'More', cards: () => [coloursCard(), copiesCard(), earlierCard()] },
};

// Set up: the names of its parts, then whichever one is open.
function drawSetup() {
  const ids = Object.keys(PARTS);
  const open = (id) => {
    part = id;
    tell('');
    render();
  };
  const next = ids[ids.indexOf(part) + 1];
  $('parts').replaceChildren(...pick(ids, part, (id) => PARTS[id].name, open));
  $('setup').replaceChildren(
    ...PARTS[part].cards(),
    // A way through for someone starting from nothing.
    ...(next && next !== 'more'
      ? [
          el('button', {
            type: 'button',
            className: 'button plain',
            textContent: `Next: ${PARTS[next].name}`,
            onclick: () => {
              open(next);
              $('parts').scrollIntoView();
              $('parts').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
            },
          }),
        ]
      : []),
  );
}

let pressing = false; // whether a finger or mouse button is down
addEventListener('pointerdown', () => (pressing = true), true);
for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => (pressing = false), true);
/** Redraws once any tap in progress has finished. Redrawing straight away would remove the button being tapped. */
function redrawSoon() {
  setTimeout(() => (pressing ? redrawSoon() : render()), 50);
}

/**
 * Redrawing replaces every control, which would send keyboard users back to the top of the page. This notes which
 * one was in use and returns a function that finds its replacement: by what it's called or, failing that, its place.
 */
function holdFocus() {
  const all = () => [...$('app').querySelectorAll('button, input, select, a, summary')].filter((x) => x.offsetParent);
  const called = (x) =>
    `${x.tagName} ${x.type} ${x.getAttribute('aria-label') ?? x.labels?.[0]?.textContent ?? x.textContent}`;
  const was = document.activeElement;
  const before = all();
  const place = before.indexOf(was);
  if (place < 0) return () => {};
  const name = called(was);
  const nth = before.filter((x) => called(x) === name).indexOf(was);
  return () => {
    if (document.activeElement !== document.body) return; // still there, or already moved on purpose
    const after = all();
    const same = after.filter((x) => called(x) === name);
    (same[nth] ?? after[Math.min(place, after.length - 1)])?.focus({ preventScroll: true });
  };
}

// Draws the page from the plan.
function render() {
  const giveBackFocus = holdFocus();
  if (!P.people(plan).some((m) => m.id === who)) who = plan.adults[0].id;
  for (const b of $('views').children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  for (const v of ['day', 'week', 'setup']) $(v).hidden = v !== view;
  $('undo').disabled = !past.length;
  $('parts').hidden = view !== 'setup';
  // Most of Set up is the same all year, so there's no need to choose a week there.
  $('season').hidden = view === 'setup' && part !== 'weeks';
  drawSeason();
  drawGaps();
  ({ day: drawDay, week: drawWeek, setup: drawSetup })[view]();
  giveBackFocus();
}
// Day, Week and Set up.
$('views').addEventListener('click', (e) => {
  const v = e.target.dataset.view;
  if (v) {
    view = v;
    tell('');
    render();
  }
});

// Nothing can be changed until the real plan has arrived, so a bad connection can't wipe it.
(async function start() {
  try {
    const { ok, data } = await ask('GET');
    if (!ok) throw new Error(data.error);
    token = (await ask('GET', undefined, '/link')).data.token ?? null;
    if (!data.plan) view = 'setup';
    const found = P.read(data.plan);
    // Never open on an empty holiday week: it looks as if everything's been lost.
    if (P.holidayOn(found, date) && !P.empty(P.week(found, 'holiday'))) season = 'holiday';
    take(data);
    saved('');
    tell(
      data.plan
        ? ''
        : 'Start with everyone’s names, then fill in work and school. If you have a copy of a plan, bring it in under More.',
    );
    $('app').hidden = false;
  } catch (error) {
    tell(
      error.message === 'offline'
        ? 'The plan didn’t load. Reload the page, and sign in again if it asks.'
        : error.message,
      true,
    );
  }
})();
