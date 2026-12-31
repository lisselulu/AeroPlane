'use strict';

const KEY = 'aeroTrips.v1';
const TYPES = {
  sight: ['📷', '#1e9be0'], activity: ['🥾', '#4cb52c'], food: ['🍽️', '#f08a1d'],
  stay: ['🛏️', '#8a5cd6'], travel: ['🚗', '#0fa9a0']
};
const DAY_COLORS = ['#0a84d8','#2fa836','#e8720c','#8b4fd9','#d9366b','#0c9d99','#b08400','#4357d6','#c0392b','#3d7a1f'];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const str = (v, max = 20000) => (typeof v === 'string' ? v.slice(0, max) : '');

// ---------- data ----------
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isoToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// Cleans anything loaded from storage or an imported file.
function normalise(t) {
  const days = Math.min(90, Math.max(1, parseInt(t.days, 10) || 1));
  const num = (v, lim) => (v !== null && v !== '' && isFinite(v) && Math.abs(v) <= lim ? Number(v) : null);
  const journal = {};
  for (const [k, v] of Object.entries(t.journal || {})) {
    if (/^\d{1,2}$/.test(k)) journal[k] = { text: str(v && v.text), mood: str(v && v.mood, 4) };
  }
  return {
    id: /^[a-z0-9]+$/i.test(t.id) ? t.id : uid(),
    name: str(t.name, 80) || 'Untitled trip',
    start: isDate(t.start) ? t.start : isoToday(),
    days,
    items: (Array.isArray(t.items) ? t.items : []).map((i) => ({
      id: uid(), title: str(i.title, 120) || 'Untitled',
      type: Object.hasOwn(TYPES, i.type) ? i.type : 'activity',
      day: Number.isInteger(i.day) && i.day >= 0 && i.day < 90 ? i.day : null,
      start: isTime(i.start) ? i.start : '', end: isTime(i.end) ? i.end : '',
      place: str(i.place, 160), lat: num(i.lat, 90), lng: num(i.lng, 180), notes: str(i.notes)
    })),
    todos: (Array.isArray(t.todos) ? t.todos : []).map((x) => ({
      id: uid(), text: str(x.text, 200), group: str(x.group, 40) || 'General', done: !!x.done, due: isDate(x.due) ? x.due : ''
    })),
    notes: (Array.isArray(t.notes) ? t.notes : []).map((n) => ({ id: uid(), title: str(n.title, 120), body: str(n.body) })),
    journal
  };
}

function sampleTrip() {
  const s = window.SAMPLE_TRIP;
  return normalise({
    name: s.name, start: s.start, days: s.days,
    items: s.items.map(([day, start, end, type, title, place, lat, lng, notes]) => ({ day: day - 1, start, end, type, title, place, lat, lng, notes })),
    todos: s.todos.map(([text, group]) => ({ text, group })),
    notes: s.notes.map(([title, body]) => ({ title, body }))
  });
}

let state;
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && raw.trips && raw.trips.length) {
      const trips = raw.trips.map(normalise);
      return { trips, current: trips.some((t) => t.id === raw.current) ? raw.current : trips[0].id };
    }
  } catch (e) { console.warn('Could not read saved data', e); }
  const t = sampleTrip();
  return { trips: [t], current: t.id };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { toast('Could not save in this browser. Use Export to keep a copy.'); }
}
const trip = () => state.trips.find((t) => t.id === state.current);

const dateOf = (i) => { const [y, m, d] = trip().start.split('-').map(Number); return new Date(y, m - 1, d + i); };
const fmt = (i, o = { weekday: 'short', day: 'numeric', month: 'short' }) => dateOf(i).toLocaleDateString(undefined, o);
const byTime = (a, b) => (a.start || '99').localeCompare(b.start || '99');
const itemsOn = (d) => trip().items.filter((i) => i.day === d).sort(byTime);
const unscheduled = () => trip().items.filter((i) => i.day === null || i.day >= trip().days);
const hasLoc = (i) => i.lat !== null && i.lng !== null;
const dayColor = (d) => (d === null || d >= trip().days ? '#64798a' : DAY_COLORS[d % DAY_COLORS.length]);

let view = 'map', calMode = 'trip', calDay = 0, mapDay = 'all';

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3500);
}

// ---------- map ----------
let map, layer, placing = null, drawToken = 0;
const markers = new Map();
const routeCache = new Map();
let nextRoute = 0;

function initMap() {
  if (map || !window.L) return;
  map = L.map('map', { worldCopyJump: true }).setView([-43.9, 170.5], 6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('click', (e) => {
    if (!placing) return;
    const done = placing; placing = null; setHint();
    const p = e.latlng.wrap();
    done(+p.lat.toFixed(5), +p.lng.toFixed(5));
  });
}

function setHint(msg) {
  $('#mapHint').textContent = msg || (placing ? 'Click the map to place the pin. Press Esc to cancel.' : '');
  $('#map').classList.toggle('placing', !!placing);
}

function renderMap(fit = true) {
  const t = trip();
  if (mapDay !== 'all' && mapDay >= t.days) mapDay = 'all';
  $('#dayFilter').innerHTML = `<button class="chip ${mapDay === 'all' ? 'on' : ''}" data-day="all">Whole trip</button>` +
    Array.from({ length: t.days }, (_, d) => `<button class="chip ${mapDay === d ? 'on' : ''}" data-day="${d}" style="--c:${dayColor(d)}">Day ${d + 1}</button>`).join('');

  const days = mapDay === 'all' ? [...Array(t.days).keys()] : [mapDay];
  const card = (i) => `<button class="place" data-item="${i.id}" style="--c:${dayColor(i.day)}">
      <span>${TYPES[i.type][0]}</span>
      <span><b>${esc(i.title)}</b><small>${esc([i.start, i.place].filter(Boolean).join(' · '))}${hasLoc(i) ? '' : ' (no pin)'}</small></span>
    </button>`;
  let html = days.map((d) => {
    const list = itemsOn(d);
    return `<h4 style="color:${dayColor(d)}">Day ${d + 1} · ${esc(fmt(d))} <small data-leg="${d}"></small></h4>` +
      (list.map(card).join('') || '<p class="empty">Nothing planned yet.</p>');
  }).join('');
  if (mapDay === 'all' && unscheduled().length) html += '<h4>Ideas and key places</h4>' + unscheduled().map(card).join('');
  $('#placeList').innerHTML = html;

  initMap();
  if (!map) { $('#map').innerHTML = '<p class="empty">The map could not load. Check your connection and refresh.</p>'; return; }
  map.invalidateSize();
  drawPins(days, fit);
}

function drawPins(days, fit) {
  const token = ++drawToken;
  layer.clearLayers(); markers.clear();
  const shown = [...days.flatMap(itemsOn), ...(mapDay === 'all' ? unscheduled() : [])].filter(hasLoc);
  // Group items sharing a spot so one pin does not hide another.
  const spots = new Map();
  shown.forEach((i) => {
    const k = `${i.lat.toFixed(4)},${i.lng.toFixed(4)}`;
    if (!spots.has(k)) spots.set(k, []);
    spots.get(k).push(i);
  });
  spots.forEach((list) => {
    const f = list[0];
    const label = f.day === null || f.day >= trip().days ? '★' : f.day + 1;
    const icon = L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28], html: `<div class="pin" style="--c:${dayColor(f.day)}"><span>${label}</span></div>` });
    const popup = list.map((i) => `<div class="pop"><b>${TYPES[i.type][0]} ${esc(i.title)}</b><br><small>${i.day === null || i.day >= trip().days ? 'Unscheduled' : 'Day ' + (i.day + 1)} ${esc(i.start)}</small><br><button class="btn small" data-item="${i.id}">Edit</button>
      <a href="https://www.google.com/maps/search/?api=1&query=${i.lat},${i.lng}" target="_blank" rel="noopener">Google Maps</a></div>`).join('<hr>');
    const m = L.marker([f.lat, f.lng], { icon, title: f.title }).bindPopup(popup).addTo(layer);
    list.forEach((i) => markers.set(i.id, m));
  });
  if (fit && shown.length) map.fitBounds(shown.map((i) => [i.lat, i.lng]), { padding: [40, 40], maxZoom: 13 });
  drawRoutes(days, token);
}

// Each day's line starts where the previous day ended, so travel legs join up.
async function drawRoutes(days, token) {
  const roads = $('#roads').checked;
  for (const d of days) {
    const pts = itemsOn(d).filter(hasLoc).map((i) => [i.lat, i.lng]);
    if (!pts.length) continue;
    for (let p = d - 1; p >= 0; p--) {
      const prev = itemsOn(p).filter(hasLoc);
      if (prev.length) { const l = prev[prev.length - 1]; pts.unshift([l.lat, l.lng]); break; }
    }
    const path = pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
    if (path.length < 2) continue;
    const route = roads ? await roadRoute(path) : null;
    if (token !== drawToken) return;
    L.polyline(route ? route.line : path, { color: dayColor(d), weight: 4, opacity: 0.85, dashArray: route ? null : '8 8' }).addTo(layer);
    const leg = $(`[data-leg="${d}"]`);
    if (leg && route) leg.textContent = `about ${Math.round(route.km)} km, ${Math.floor(route.min / 60)} h ${Math.round(route.min % 60)} min driving`;
    if (roads && !route) setHint('Some road routes are unavailable, so dashed straight lines are shown for them.');
  }
}

async function roadRoute(path) {
  const key = path.map((p) => `${p[1]},${p[0]}`).join(';');
  if (routeCache.has(key)) return routeCache.get(key);
  // Free server: space requests at least a second apart.
  const slot = Math.max(Date.now(), nextRoute);
  nextRoute = slot + 1100;
  await new Promise((ok) => setTimeout(ok, slot - Date.now()));
  try {
    const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${key}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
    const r = (await res.json()).routes[0];
    const out = { line: r.geometry.coordinates.map(([x, y]) => [y, x]), km: r.distance / 1000, min: Math.round(r.duration / 60) };
    routeCache.set(key, out);
    return out;
  } catch (e) { return null; }
}

async function searchPlaces(q) {
  const box = $('#searchResults');
  box.hidden = false; box.textContent = 'Searching…';
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`);
    const list = await res.json();
    box.innerHTML = list.length
      ? list.map((r) => `<button data-lat="${esc(r.lat)}" data-lng="${esc(r.lon)}" data-name="${esc(r.display_name)}">${esc(r.display_name)}</button>`).join('')
      : '<p class="empty">No matches. Try a different spelling, or use Drop a pin.</p>';
  } catch (e) {
    box.innerHTML = '<p class="empty">Search is unavailable right now. Use Drop a pin instead.</p>';
  }
}

// ---------- calendar ----------
const mins = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const HOUR = 48;

// Splits overlapping events into side-by-side lanes.
function lanes(list) {
  const out = []; let group = [], ends = [], groupEnd = 0;
  const flush = () => { group.forEach((e) => (e.cols = ends.length)); group = []; ends = []; };
  list.forEach((i) => {
    const s = mins(i.start);
    const e = Math.min(1440, i.end && mins(i.end) > s ? Math.max(mins(i.end), s + 30) : s + 60);
    if (s >= groupEnd) flush();
    let col = ends.findIndex((x) => x <= s);
    if (col < 0) col = ends.length;
    ends[col] = e; groupEnd = group.length ? Math.max(groupEnd, e) : e;
    const ev = { i, s, e, col };
    group.push(ev); out.push(ev);
  });
  flush();
  return out;
}

function timeGrid(days) {
  const timed = days.flatMap(itemsOn).filter((i) => i.start);
  const first = Math.min(7, ...timed.map((i) => Math.floor(mins(i.start) / 60)));
  const hours = Array.from({ length: 24 - first }, (_, k) => first + k);
  const head = days.map((d) => `<button class="col-head" data-goto="${d}" style="--c:${dayColor(d)}"><b>Day ${d + 1}</b><small>${esc(fmt(d))}</small></button>`).join('');
<<<<<<< HEAD
  const anytime = days.map((d) => `<div>${itemsOn(d).filter((i) => !i.start).map((i) => `<button class="tag" data-item="${i.id}" style="--c:${TYPES[i.type][1]}">${esc(i.title)}</button>`).join('')}</div>`).join('');
=======
  const anytime = days.map((d) => `<div>${itemsOn(d).filter((i) => !i.start).map((i) => `<button class="tag" data-item="${i.id}">${esc(i.title)}</button>`).join('')}</div>`).join('');
>>>>>>> 729efd5c5cd229c73a5bd97735f9d8441e959ee4
  const cols = days.map((d) => `<div class="col" data-slot="${d}" data-first="${first}" style="height:${hours.length * HOUR}px">` +
    lanes(itemsOn(d).filter((i) => i.start)).map(({ i, s, e, col, cols }) => `<button class="event" data-item="${i.id}"
      style="--c:${TYPES[i.type][1]};top:${(s / 60 - first) * HOUR}px;height:${((e - s) / 60) * HOUR - 2}px;left:${(col / cols) * 100}%;width:${100 / cols}%">
      <b>${TYPES[i.type][0]} ${esc(i.title)}</b><small>${esc(i.start)}${i.end ? '–' + esc(i.end) : ''} ${esc(i.place)}</small>
      ${days.length === 1 && i.notes ? `<small>${esc(i.notes)}</small>` : ''}</button>`).join('') + '</div>').join('');
  return `<div class="tg-wrap"><div class="tg ${days.length === 1 ? 'single' : ''}" style="--n:${days.length}">
      <div></div>${head}
      <small>Any time</small>${anytime}
      <div class="hours">${hours.map((h) => `<small style="height:${HOUR}px">${String(h).padStart(2, '0')}:00</small>`).join('')}</div>${cols}
    </div></div><p class="hint">Click an empty slot to add something at that time.</p>`;
}

function renderCalendar() {
  const n = trip().days;
  calDay = Math.min(Math.max(calDay, 0), n - 1);
  $$('#calMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === calMode));
  $$('.cal-nav button').forEach((b) => (b.style.visibility = calMode === 'trip' ? 'hidden' : ''));
  const body = $('#calBody');
  if (calMode === 'day') {
    $('#calTitle').textContent = `Day ${calDay + 1} · ${fmt(calDay, { weekday: 'long', day: 'numeric', month: 'long' })}`;
    body.innerHTML = timeGrid([calDay]);
  } else if (calMode === 'week') {
    const from = Math.floor(calDay / 7) * 7;
    const days = Array.from({ length: Math.min(7, n - from) }, (_, k) => from + k);
    $('#calTitle').textContent = `Week ${from / 7 + 1} · ${fmt(days[0])} to ${fmt(days[days.length - 1])}`;
    body.innerHTML = timeGrid(days);
  } else {
    $('#calTitle').textContent = `${fmt(0)} to ${fmt(n - 1)} · ${n} days`;
    body.innerHTML = '<div class="trip-grid">' + Array.from({ length: n }, (_, d) => `<article class="daycard" style="--c:${dayColor(d)}">
        <button class="daycard-head" data-goto="${d}"><b>Day ${d + 1}</b><small>${esc(fmt(d))}</small></button>
<<<<<<< HEAD
        ${itemsOn(d).map((i) => `<button class="line" data-item="${i.id}" style="--c:${dayColor(d)}"><time>${esc(i.start || '—')}</time> ${TYPES[i.type][0]} ${esc(i.title)}</button>`).join('') || '<p class="empty">Free day</p>'}
=======
        ${itemsOn(d).map((i) => `<button class="line" data-item="${i.id}"><time>${esc(i.start || '—')}</time> ${TYPES[i.type][0]} ${esc(i.title)}</button>`).join('') || '<p class="empty">Free day</p>'}
>>>>>>> 729efd5c5cd229c73a5bd97735f9d8441e959ee4
      </article>`).join('') + '</div>';
  }
}

// ---------- notes, journal, todo ----------
function renderNotes() {
  $('#notesGrid').innerHTML = trip().notes.map((n) => `<article class="note" data-note="${n.id}">
      <input data-field="title" value="${esc(n.title)}" placeholder="Title" aria-label="Note title">
      <textarea data-field="body" rows="8" placeholder="Write anything…" aria-label="Note">${esc(n.body)}</textarea>
      <button class="link" data-action="note-del">Delete</button>
    </article>`).join('') || '<p class="empty">No notes yet.</p>';
}

function renderJournal() {
  const moods = ['😍', '😊', '😐', '😴', '😖'];
  $('#journalList').innerHTML = Array.from({ length: trip().days }, (_, d) => {
    const j = trip().journal[d] || { text: '', mood: '' };
    const did = itemsOn(d).map((i) => i.title).join(' · ');
    return `<article class="entry" data-entry="${d}" style="--c:${dayColor(d)}">
      <header><h3>Day ${d + 1} · ${esc(fmt(d))}</h3><span class="moods">${moods.map((m) => `<button data-mood="${m}" class="${j.mood === m ? 'on' : ''}" aria-label="Mood ${m}">${m}</button>`).join('')}</span></header>
      <small>${esc(did)}</small>
      <textarea rows="4" placeholder="How was today?" aria-label="Journal for day ${d + 1}">${esc(j.text)}</textarea>
    </article>`;
  }).join('');
}

function renderTodos() {
  const all = trip().todos;
  const done = all.filter((x) => x.done).length;
  $('#todoCount').textContent = `${done} of ${all.length} done`;
  $('#todoBar').style.width = all.length ? `${(done / all.length) * 100}%` : '0';
  const groups = [...new Set(all.map((x) => x.group))];
  $('#groups').innerHTML = groups.map((g) => `<option value="${esc(g)}">`).join('');
  $('#todoList').innerHTML = groups.map((g) => `<h4>${esc(g)}</h4>` + all.filter((x) => x.group === g).map((x) => `<div class="todo ${x.done ? 'done' : ''}" data-todo="${x.id}">
      <label><input type="checkbox" ${x.done ? 'checked' : ''}> <span>${esc(x.text)}</span></label>
      ${x.due ? `<small>due ${esc(x.due)}</small>` : ''}
      <button class="link" data-action="todo-del" aria-label="Delete task">✕</button>
    </div>`).join('')).join('') || '<p class="empty">Nothing to do. Enjoy!</p>';
}

// ---------- render ----------
function renderTripSelect() {
  $('#tripSelect').innerHTML = state.trips.map((t) => `<option value="${t.id}" ${t.id === state.current ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
}
function render(fit = true) {
  renderTripSelect();
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  $$('.view').forEach((v) => (v.hidden = v.id !== `view-${view}`));
  ({ map: () => renderMap(fit), calendar: renderCalendar, notes: renderNotes, journal: renderJournal, todo: renderTodos })[view]();
}

// ---------- dialogs ----------
const itemDialog = $('#itemDialog'), itemForm = $('#itemForm');
let editingId = null;

function openItem(id, preset = {}) {
  const i = trip().items.find((x) => x.id === id) ||
    { title: '', type: 'activity', day: view === 'calendar' && calMode === 'day' ? calDay : view === 'map' && mapDay !== 'all' ? mapDay : null, start: '', end: '', place: '', lat: null, lng: null, notes: '', ...preset };
  editingId = id || null;
  const f = itemForm.elements;
  f.day.innerHTML = '<option value="">Unscheduled</option>' + Array.from({ length: trip().days }, (_, d) => `<option value="${d}">Day ${d + 1} · ${esc(fmt(d))}</option>`).join('');
  for (const k of ['title', 'type', 'start', 'end', 'place', 'notes']) f[k].value = i[k];
  f.day.value = i.day === null || i.day >= trip().days ? '' : i.day;
  f.lat.value = i.lat ?? ''; f.lng.value = i.lng ?? '';
  $('#itemHeading').textContent = id ? 'Edit activity' : 'New activity';
  $('#itemDelete').hidden = !id;
  itemDialog.returnValue = '';
  itemDialog.showModal();
}

itemForm.addEventListener('submit', () => {
  const f = itemForm.elements;
  const data = {
    title: f.title.value.trim() || 'Untitled', type: f.type.value,
    day: f.day.value === '' ? null : Number(f.day.value),
    start: f.start.value, end: f.end.value, place: f.place.value.trim(),
    lat: f.lat.value === '' || f.lng.value === '' ? null : Number(f.lat.value),
    lng: f.lat.value === '' || f.lng.value === '' ? null : Number(f.lng.value),
    notes: f.notes.value
  };
  const found = trip().items.find((x) => x.id === editingId);
  if (found) Object.assign(found, data); else trip().items.push({ id: uid(), ...data });
  save();
  setTimeout(() => render(false));
});

$('#itemDelete').onclick = () => {
  if (!confirm('Delete this activity?')) return;
  trip().items = trip().items.filter((x) => x.id !== editingId);
  save(); itemDialog.close(); render(false);
};

$('#pickOnMap').onclick = () => {
  itemDialog.close();
  view = 'map'; render(false);
  if (!map) return itemDialog.showModal();
  placing = (lat, lng) => {
    itemForm.elements.lat.value = lat; itemForm.elements.lng.value = lng;
    itemDialog.showModal();
  };
  setHint();
};

const tripDialog = $('#tripDialog'), tripForm = $('#tripForm');
let newTrip = false;
function openTrip(isNew) {
  newTrip = isNew;
  const t = isNew ? { name: '', start: isoToday(), days: 7 } : trip();
  for (const k of ['name', 'start', 'days']) tripForm.elements[k].value = t[k];
  $('#tripHeading').textContent = isNew ? 'New trip' : 'Edit trip';
  $('#tripDelete').hidden = isNew;
  tripDialog.showModal();
}
tripForm.addEventListener('submit', () => {
  const f = tripForm.elements;
  const data = { name: f.name.value.trim() || 'Untitled trip', start: f.start.value, days: Number(f.days.value) };
  if (newTrip) {
    const t = normalise(data);
    state.trips.push(t); state.current = t.id; mapDay = 'all'; calDay = 0;
  } else {
    // Activities beyond a shortened trip move to Unscheduled rather than vanishing.
    trip().items.forEach((i) => { if (i.day !== null && i.day >= data.days) i.day = null; });
    Object.assign(trip(), data);
  }
  save();
  setTimeout(() => render());
});
$('#tripDelete').onclick = () => {
  if (!confirm(`Delete "${trip().name}" and everything in it? Export first if you want a copy.`)) return;
  state.trips = state.trips.filter((t) => t.id !== state.current);
  if (!state.trips.length) state.trips.push(normalise({ name: 'My trip', days: 7 }));
  state.current = state.trips[0].id;
  save(); tripDialog.close(); render();
};

// ---------- import / export ----------
function exportTrip() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(trip(), null, 2)], { type: 'application/json' }));
  a.download = trip().name.replace(/[^\p{L}\p{N}]+/gu, '-') + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#importFile').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.items)) throw new Error('not a trip');
    const t = normalise(data);
    const same = state.trips.findIndex((x) => x.id === t.id);
    if (same >= 0 && confirm(`Replace your copy of "${state.trips[same].name}"? Cancel keeps both.`)) state.trips[same] = t;
    else { if (same >= 0) t.id = uid(); state.trips.push(t); }
    state.current = t.id; mapDay = 'all'; calDay = 0;
    save(); render(); toast('Trip imported.');
  } catch (err) { toast('That file is not a trip exported from this app.'); }
};

// ---------- events ----------
const actions = {
  'trip-new': () => openTrip(true),
  'trip-edit': () => openTrip(false),
  export: exportTrip,
  import: () => $('#importFile').click(),
  'item-new': () => openItem(null),
  'cal-prev': () => { calDay -= calMode === 'week' ? 7 : 1; renderCalendar(); },
  'cal-next': () => {
    const next = calMode === 'week' ? (Math.floor(calDay / 7) + 1) * 7 : calDay + 1;
    if (next < trip().days) calDay = next;
    renderCalendar();
  },
  'cal-expand': () => {
    const on = document.body.classList.toggle('expanded');
    $('#expandBtn').textContent = on ? 'Shrink' : 'Expand';
  },
  'note-new': () => { trip().notes.unshift({ id: uid(), title: '', body: '' }); save(); renderNotes(); $('#notesGrid input').focus(); },
  'note-del': (el) => {
    if (!confirm('Delete this note?')) return;
    const id = el.closest('[data-note]').dataset.note;
    trip().notes = trip().notes.filter((n) => n.id !== id); save(); renderNotes();
  },
  'todo-del': (el) => {
    const id = el.closest('[data-todo]').dataset.todo;
    trip().todos = trip().todos.filter((x) => x.id !== id); save(); renderTodos();
  }
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('button, .col');
  if (!el) return;
  const d = el.dataset;
  if (el.hasAttribute('data-close')) return el.closest('dialog').close();
  if (d.action) return actions[d.action](el);
  if (d.view) { view = d.view; placing = null; setHint(); document.body.classList.remove('expanded'); $('#expandBtn').textContent = 'Expand'; return render(); }
  if (d.mode) { calMode = d.mode; return renderCalendar(); }
  if (d.goto) { calDay = Number(d.goto); calMode = 'day'; return renderCalendar(); }
  if (d.day) { mapDay = d.day === 'all' ? 'all' : Number(d.day); setHint(); return renderMap(); }
  if (d.mood) {
    const day = el.closest('[data-entry]').dataset.entry;
    const j = (trip().journal[day] ||= { text: '', mood: '' });
    j.mood = j.mood === d.mood ? '' : d.mood;
    save();
    $$('button', el.parentElement).forEach((b) => b.classList.toggle('on', b.dataset.mood === j.mood));
    return;
  }
  if (d.item) {
    const m = markers.get(d.item);
    if (el.classList.contains('place') && m) {
      // First click shows the pin, second click edits.
      if (!m.isPopupOpen()) { map.setView(m.getLatLng(), Math.max(map.getZoom(), 11)); m.openPopup(); return; }
    }
    return openItem(d.item);
  }
  if (d.lat) {
    $('#searchResults').hidden = true;
    const name = d.name.split(',')[0];
    return openItem(null, { title: name, place: name, lat: Number(d.lat), lng: Number(d.lng), type: 'sight' });
  }
  if (d.slot) {
    const h = Math.min(23, Number(d.first) + Math.floor((e.clientY - el.getBoundingClientRect().top) / HOUR));
    const pad = (n) => String(n).padStart(2, '0') + ':00';
    return openItem(null, { day: Number(d.slot), start: pad(h), end: h < 23 ? pad(h + 1) : '23:59' });
  }
});

document.addEventListener('input', (e) => {
  const note = e.target.closest('[data-note]');
  if (note) { trip().notes.find((n) => n.id === note.dataset.note)[e.target.dataset.field] = e.target.value; return save(); }
  const entry = e.target.closest('[data-entry]');
  if (entry) { (trip().journal[entry.dataset.entry] ||= { text: '', mood: '' }).text = e.target.value; save(); }
});

document.addEventListener('change', (e) => {
  const todo = e.target.closest('[data-todo]');
  if (todo) { trip().todos.find((x) => x.id === todo.dataset.todo).done = e.target.checked; save(); renderTodos(); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && placing) { placing = null; setHint(); }
});

$('#tripSelect').onchange = (e) => { state.current = e.target.value; mapDay = 'all'; calDay = 0; save(); render(); };
$('#roads').onchange = () => { setHint(); renderMap(false); };
$('#searchForm').onsubmit = (e) => {
  e.preventDefault();
  const q = $('#searchInput').value.trim();
  if (q) searchPlaces(q);
};
$('#searchInput').oninput = (e) => { if (!e.target.value) $('#searchResults').hidden = true; };
$('#dropPin').onclick = () => {
  if (!map) return;
  placing = (lat, lng) => openItem(null, { lat, lng });
  setHint();
};
$('#todoForm').onsubmit = (e) => {
  e.preventDefault();
  const text = $('#todoText').value.trim();
  if (!text) return;
  trip().todos.push({ id: uid(), text, group: $('#todoGroup').value.trim() || 'General', due: $('#todoDue').value, done: false });
  save(); $('#todoText').value = ''; $('#todoDue').value = ''; renderTodos();
};

state = load();
save();
render();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
