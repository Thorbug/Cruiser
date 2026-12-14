'use strict';

const icons = {
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8"/>',
  navigation: '<path d="m3 11 18-8-8 18-2-8-8-2Z"/>',
  list: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h4"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  car: '<path d="m5 11 2-5h10l2 5M5 18v2m14-2v2M7 14h1m8 0h1"/><rect x="3" y="11" width="18" height="7" rx="2"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  play: '<path d="m8 5 12 7-12 7Z" fill="currentColor"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pencil: '<path d="m13 6 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14l-1 6Z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/>',
  share: '<path d="M12 15V3m-4 4 4-4 4 4M8 11H5v10h14V11h-3"/>'
};
const $ = id => document.getElementById(id);
function icon(element, name) {
  element.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>';
}
document.querySelectorAll('[data-icon]').forEach(element => icon(element, element.dataset.icon));

// Keep the original keys so the rename preserves existing trips on this origin.
const historyKey = 'fahrspur.trips.v1';
const activeKey = 'fahrspur.active.v1';
const project = $('project');
const editDialog = $('edit-trip');
const editProject = $('edit-project');
const editFeedback = $('edit-feedback');
const deleteDialog = $('delete-trip');
const deleteFeedback = $('delete-feedback');
const gps = $('gps-status');
const feedback = $('feedback');
const number = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const shortDate = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short' });
const dateTime = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });
let active = read(sessionStorage, activeKey, null);
let lastTrip = null;
let openVisit = read(localStorage, historyKey, []).find(isOpenVisit);
let watchId = null;
let gpsDenied = false;
let lastGpsProbe = 0;
let wakeLock = null;
let storageWarning = false;
let editTripId = null;
let deleteTripId = null;
let offlineReady = false;
const gpsOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
const gpsGapMs = 30000;
const maxEstimateMs = 120000;
const maxEstimateMeters = 1500;

function read(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function checkpoint() {
  try {
    if (active) sessionStorage.setItem(activeKey, JSON.stringify(active));
    else sessionStorage.removeItem(activeKey);
    storageWarning = false;
    return true;
  } catch {
    storageWarning = true;
    return false;
  }
}
function isOpenVisit(trip) {
  return trip.visit && trip.visit.end == null;
}
function saveVisitEnd(id, end) {
  const trips = JSON.parse(localStorage.getItem(historyKey)) ?? [];
  const trip = trips.find(item => item.id === id);
  if (!trip || !isOpenVisit(trip)) return false;
  trip.visit.end = Math.max(end, trip.end);
  localStorage.setItem(historyKey, JSON.stringify(trips));
  return true;
}
function status(label, state = '') {
  gps.lastElementChild.textContent = label;
  gps.dataset.state = state;
}
function message(text) {
  feedback.textContent = text;
  feedback.hidden = !text;
}
function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}
function distanceBetween(a, b) {
  const radians = Math.PI / 180;
  const lat = (b.lat - a.lat) * radians / 2;
  const lon = (b.lon - a.lon) * radians / 2;
  const h = Math.sin(lat) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lon) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}
function updateMetrics() {
  const trip = active || openVisit || lastTrip;
  $('departure').textContent = trip ? time.format(trip.start) : '–:–';
  $('arrival').textContent = trip?.end ? time.format(trip.end) : '–:–';
  $('departure').title = trip ? dateTime.format(trip.start) : '';
  $('arrival').title = trip?.end ? dateTime.format(trip.end) : '';
  if (!active && openVisit) {
    $('departure').textContent = time.format(openVisit.end);
    $('departure').title = dateTime.format(openVisit.end);
    $('arrival').textContent = duration(Date.now() - openVisit.end);
    $('arrival').title = '';
  }
  $('duration').textContent = trip ? duration((trip.end || Date.now()) - trip.start) : '00:00:00';
  $('distance').firstChild.textContent = trip?.segments ? number.format(trip.meters / 1000) + ' ' : trip ? '— ' : '0,0 ';
}
function renderTrack() {
  const points = (active || openVisit || lastTrip)?.points || [];
  if (!$('map').clientWidth) return;
  const following = !!active && !active.end;
  $('map').dataset.street = !!points.length;
  const hasMap = renderLiveStreetMap(points, following);
  $('live-map').hidden = !points.length;
  $('map-marker').hidden = points.length > 0;
  $('map-caption').hidden = hasMap;
  $('route-canvas').hidden = hasMap;
  if (!hasMap) {
    $('map-caption').textContent = following ? 'Warte auf GPS' : 'Streckenansicht';
    draw($('route-canvas'), points);
  }
}
function draw(canvas, points) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.strokeStyle = '#d7e3d3';
  for (let x = 0; x < width; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 22) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  if (!points.length) {
    ctx.strokeStyle = '#d0dfca';
    for (const radius of [35, 57, 79]) {
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    return;
  }
  const first = points[0];
  const longitudeScale = Math.cos(first.lat * Math.PI / 180);
  const positions = points.map(point => ({
    x: ((((point.lon - first.lon) + 540) % 360) - 180) * longitudeScale,
    y: first.lat - point.lat,
    break: point.break,
    estimated: point.estimated
  }));
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  for (const point of positions) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const scale = Math.min((width - 36) / (maxX - minX || 1e-8), (height - 36) / (maxY - minY || 1e-8));
  const screenX = point => width / 2 + (point.x - (maxX + minX) / 2) * scale;
  const screenY = point => height / 2 + (point.y - (maxY + minY) / 2) * scale;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const estimated of [false, true]) {
    ctx.strokeStyle = estimated ? '#a55918' : '#386c48';
    ctx.setLineDash(estimated ? [5, 6] : []);
    ctx.beginPath();
    positions.forEach((point, index) => {
      if (!index) return;
      const previous = positions[index - 1];
      if (!point.break && !!point.estimated === estimated) {
        ctx.moveTo(screenX(previous), screenY(previous));
        ctx.lineTo(screenX(point), screenY(point));
      }
    });
    ctx.stroke();
  }
  positions.forEach((point, index) => {
    if (index && !point.break && index !== positions.length - 1) return;
    ctx.fillStyle = index === positions.length - 1 ? '#577934' : '#386c48';
    ctx.beginPath();
    ctx.arc(screenX(point), screenY(point), 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

function updateControls() {
  const visiting = !active && !!openVisit;
  $('tracking').dataset.recording = !!active && !active.end;
  project.readOnly = !!active;
  $('project-label').textContent = visiting ? 'Nächstes Ziel oder Projekt' : 'Ziel oder Projektname';
  project.placeholder = visiting ? 'z. B. Baustelle Nord, Firma oder Zuhause' : 'z. B. Baustelle Mitte';
  $('departure-label').textContent = visiting ? 'Ankunft vor Ort' : 'Abfahrt';
  $('arrival-label').textContent = visiting ? 'Zeit vor Ort' : 'Ankunft';
  $('action-text').textContent = active?.end ? 'Speichern erneut versuchen'
    : active ? 'Ankommen & Termin starten' : visiting ? 'Weiterfahrt starten' : 'Fahrt starten';
  icon($('action-icon'), active ? 'stop' : 'play');
  $('finish').hidden = !visiting && (!active || !!active.end);
  $('finish').textContent = visiting ? 'Termin beenden' : 'Fahrt ohne Termin beenden';
  $('trip-button').dataset.active = !!active;
  $('trip-title').textContent = active ? 'Laufende Fahrt' : visiting ? 'Termin vor Ort' : 'Neue Fahrt';
  const origin = active?.previousTripId
    ? read(localStorage, historyKey, []).find(trip => trip.id === active.previousTripId)?.project : '';
  $('trip-context').textContent = visiting ? openVisit.project : origin ? 'Abfahrt von ' + origin : '';
  $('trip-context').hidden = !$('trip-context').textContent;
  updateMetrics();
  renderTrack();
}
function acceptPosition(position) {
  if (!active || active.end) return;
  const { latitude: lat, longitude: lon, accuracy } = position.coords;
  const timestamp = position.timestamp;
  if (timestamp < active.start || timestamp <= (active.lastFix ?? 0)) return;
  if (!Number.isFinite(accuracy) || accuracy > 50) {
    status('GPS ungenau', 'warning');
    return;
  }
  const point = { lat, lon, accuracy, timestamp };
  const previous = active.points.at(-1);
  const missingFor = timestamp - (active.lastFix ?? active.start);
  const gap = previous && (active.interrupted || missingFor > gpsGapMs);
  const meters = previous ? distanceBetween(previous, point) : 0;
  const moved = previous && meters >= Math.max(6, (accuracy + previous.accuracy) / 2);
  const plausible = !previous || meters / ((timestamp - previous.timestamp) / 1000) <= 75;
  if (!gap && !plausible) return;

  // Use the straight-line distance only when reliable fixes bound a short outage.
  const bridge = gap && plausible && missingFor <= maxEstimateMs && meters <= maxEstimateMeters;
  if (gap && !bridge) {
    point.break = true;
    active.gaps = true;
  }
  if (!previous && missingFor > gpsGapMs) active.gaps = true;
  if (bridge && moved) {
    point.estimated = true;
    active.estimatedMeters = (active.estimatedMeters ?? 0) + meters;
  }
  if (!previous || point.break || moved) active.points.push(point);
  if (previous && !point.break) {
    if (moved) active.meters += meters;
    active.segments++;
  }
  active.interrupted = false;
  active.lastFix = timestamp;
  checkpoint();
  status('GPS aktiv', 'tracking');
  message(storageWarning ? 'Der Browser konnte den Zwischenstand nicht speichern.' : '');
  updateMetrics();
  renderTrack();
}
function locationError(trip, error) {
  if (active !== trip || trip.end) return;
  if (error.code === 1) {
    gpsDenied = true;
    status('GPS gesperrt', 'warning');
    message('Erlaube den Standortzugriff im Browser. Ohne GPS kann keine Strecke berechnet werden.');
    return;
  }
  if (Date.now() - (trip.lastFix ?? trip.start) >= gpsOptions.timeout) {
    trip.interrupted = true;
    status('GPS wird gesucht', 'warning');
    message('Cruiser wartet auf ein neues GPS-Signal. Lass die App geöffnet.');
  }
}
function watchTrip() {
  status('GPS wird gesucht');
  gpsDenied = false;
  lastGpsProbe = 0;
  const trip = active;
  watchId = navigator.geolocation.watchPosition(
    position => { if (active === trip) acceptPosition(position); },
    error => locationError(trip, error), gpsOptions
  );
  requestWakeLock();
}
function retryStaleGPS() {
  const trip = active;
  const now = Date.now();
  if (!trip || trip.end || watchId === null || gpsDenied || document.hidden ||
      now - (trip.lastFix ?? trip.start) < 20000 || now - lastGpsProbe < gpsOptions.timeout) return;
  lastGpsProbe = now;
  navigator.geolocation.getCurrentPosition(
    position => { if (active === trip) acceptPosition(position); },
    error => locationError(trip, error), gpsOptions
  );
}
async function requestWakeLock() {
  const trip = active;
  if (!trip || !navigator.wakeLock || document.hidden || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (active === trip) wakeLock = lock;
    else await lock.release();
  } catch {
    // The browser may refuse to keep the screen awake.
  }
}
function startTrip() {
  const name = project.value.trim();
  if (!name) {
    project.setCustomValidity('Bitte gib einen Projektnamen ein.');
    project.reportValidity();
    return;
  }
  if (!navigator.geolocation || !window.isSecureContext) {
    status('GPS nicht verfügbar', 'warning');
    message('Die Standorterfassung benötigt einen Browser mit GPS-Zugriff und eine sichere Verbindung.');
    return;
  }
  const previous = openVisit;
  const start = Math.max(Date.now(), previous?.end ?? 0);
  active = { id: crypto.randomUUID(), project: name, start, points: [], meters: 0, segments: 0, gaps: false };
  if (previous) {
    active.previousTripId = previous.id;
    try {
      if (!checkpoint() || !saveVisitEnd(previous.id, start)) throw new Error('Visit not saved');
    } catch {
      active = null;
      checkpoint();
      renderHistory();
      message('Die Weiterfahrt konnte nicht gespeichert werden. Prüfe das Fahrtenbuch und versuche es erneut.');
      return;
    }
    openVisit = null;
  }
  project.value = name;
  checkpoint();
  message('Erlaube den Standortzugriff und warte vor dem Losfahren auf „GPS aktiv“.');
  updateControls();
  renderHistory();
  watchTrip();
}
function finishVisit() {
  try {
    if (saveVisitEnd(openVisit.id, Date.now())) lastTrip = openVisit;
  } catch {
    message('Der Termin konnte nicht gespeichert werden. Bitte versuche es erneut.');
    return;
  }
  message('Termin beendet.');
  renderHistory();
}
function stopTrip(startVisit) {
  if (!active.end) {
    active.end = Math.max(Date.now(), active.start);
    if (startVisit) active.visit = { end: null };
  }
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  if (active.lastFix && active.end - active.lastFix > gpsGapMs) active.gaps = true;
  try {
    const trips = read(localStorage, historyKey, []);
    localStorage.setItem(historyKey, JSON.stringify([active, ...trips.filter(trip => trip.id !== active.id)]));
  } catch {
    checkpoint();
    status('Fahrt beendet', 'warning');
    message('Die Fahrt konnte nicht gespeichert werden. Prüfe den freien Browserspeicher und versuche es erneut.');
    updateControls();
    return;
  }
  lastTrip = active;
  active = null;
  checkpoint();
  project.value = '';
  status(lastTrip.visit ? 'GPS pausiert' : 'GPS bereit');
  const detail = lastTrip.segments ? tripGpsStatus(lastTrip) : 'Für eine Streckenberechnung fehlen GPS-Daten';
  message(detail === 'Erfasst' ? 'Fahrt gespeichert.' : 'Fahrt gespeichert. ' + detail + '.');
  renderHistory();
  updateControls();
}
function makeCell(label, value) {
  const cell = document.createElement('div');
  const caption = document.createElement('span');
  const text = document.createElement('strong');
  caption.textContent = label;
  text.textContent = value;
  cell.append(caption, text);
  return cell;
}
function openProjectEditor(trip) {
  editTripId = trip.id;
  editProject.value = trip.project;
  editProject.setCustomValidity('');
  editFeedback.hidden = true;
  editDialog.showModal();
  editProject.select();
}
function saveProjectName(event) {
  event.preventDefault();
  const name = editProject.value.trim();
  if (!name) {
    editProject.setCustomValidity('Bitte gib einen Projektnamen ein.');
    editProject.reportValidity();
    return;
  }
  const trips = read(localStorage, historyKey, []);
  const trip = trips.find(item => item.id === editTripId);
  if (!trip) {
    editFeedback.textContent = 'Diese Fahrt ist im Fahrtenbuch nicht mehr verfügbar.';
    editFeedback.hidden = false;
    return;
  }
  trip.project = name;
  try {
    localStorage.setItem(historyKey, JSON.stringify(trips));
  } catch {
    editFeedback.textContent = 'Der Projektname konnte im Browser nicht gespeichert werden.';
    editFeedback.hidden = false;
    return;
  }
  editDialog.close();
  renderHistory();
  const button = [...$('trip-list').querySelectorAll('[data-edit-trip]')]
    .find(element => element.dataset.editTrip === editTripId);
  button?.focus();
}
function openDeleteConfirmation(trip) {
  deleteTripId = trip.id;
  $('delete-description').textContent = 'Die Fahrt für „' + trip.project + '“ vom ' +
    dateTime.format(trip.start) + ' wird dauerhaft aus dem Fahrtenbuch gelöscht.';
  deleteFeedback.hidden = true;
  deleteDialog.showModal();
}
function deleteTrip(event) {
  event.preventDefault();
  try {
    const trips = JSON.parse(localStorage.getItem(historyKey)) ?? [];
    const remaining = trips.filter(trip => trip.id !== deleteTripId);
    if (remaining.length !== trips.length) {
      localStorage.setItem(historyKey, JSON.stringify(remaining));
    }
  } catch {
    deleteFeedback.textContent = 'Die Fahrt konnte im Browser nicht gelöscht werden. Bitte versuche es erneut.';
    deleteFeedback.hidden = false;
    return;
  }
  deleteDialog.close();
  renderHistory();
  $('history-title').focus();
}
function renderHistory() {
  const trips = read(localStorage, historyKey, []);
  const visit = trips.find(isOpenVisit);
  const visitChanged = openVisit?.id !== visit?.id || openVisit?.project !== visit?.project;
  openVisit = visit;
  if (visitChanged && !active) {
    status(openVisit ? 'GPS pausiert' : 'GPS bereit');
    updateControls();
  }
  if (lastTrip && !trips.some(trip => trip.id === lastTrip.id)) {
    lastTrip = null;
    if (!active) {
      message('');
      updateControls();
    }
  }
  const all = location.hash === '#fahrten';
  for (const id of ['excel-download', 'excel-share', 'export']) {
    $(id).disabled = trips.length === 0;
  }
  const list = $('trip-list');
  list.replaceChildren();
  if (!trips.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    const symbol = document.createElement('span');
    icon(symbol, 'list');
    empty.append(symbol, 'Hier erscheinen deine abgeschlossenen Fahrten.');
    list.append(empty);
  }
  for (const trip of all ? trips : trips.slice(0, 3)) {
    const row = document.createElement('article');
    row.className = 'trip';
    row.append(makeCell(shortDate.format(trip.start), trip.project),
      makeCell('Abfahrt', time.format(trip.start)),
      makeCell('Ankunft', time.format(trip.end)),
      makeCell('Strecke', trip.segments ? number.format(trip.meters / 1000) + ' km' : 'Nicht erfasst'));
    const previous = trip.previousTripId && trips.find(item => item.id === trip.previousTripId);
    if (previous || trip.visit) {
      const visitSummary = document.createElement('div');
      visitSummary.className = 'visit-summary';
      if (previous) visitSummary.append(makeCell('Weiterfahrt von', previous.project));
      if (trip.visit) {
        const period = dateTime.format(trip.end);
        const end = trip.visit.end;
        const summary = end == null ? period + ' · läuft'
          : period + ' bis ' + dateTime.format(end) + ' · ' + duration(end - trip.end);
        visitSummary.append(makeCell('Termin vor Ort', summary));
      }
      row.append(visitSummary);
    }
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary';
    edit.dataset.editTrip = trip.id;
    edit.setAttribute('aria-label', 'Projektname bearbeiten: ' + trip.project);
    const editIcon = document.createElement('span');
    icon(editIcon, 'pencil');
    edit.append(editIcon, 'Bearbeiten');
    edit.addEventListener('click', () => openProjectEditor(trip));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary danger';
    remove.setAttribute('aria-label', 'Fahrt löschen: ' + trip.project);
    const trashIcon = document.createElement('span');
    icon(trashIcon, 'trash');
    remove.append(trashIcon, 'Löschen');
    remove.addEventListener('click', () => openDeleteConfirmation(trip));
    const actions = document.createElement('div');
    actions.className = 'trip-actions';
    actions.append(edit, remove);
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = trip.points.length ? 'GPS-Strecke ansehen' : 'Fahrtdetails ansehen';
    details.append(summary);
    if (trip.points.length) {
      const map = document.createElement('div');
      map.className = 'map';
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', 'Aufgezeichnete GPS-Strecke');
      map.append(canvas);
      const street = document.createElement('button');
      street.type = 'button';
      street.className = 'secondary';
      street.textContent = 'Karte anzeigen';
      street.addEventListener('click', () => showStreetMap(trip));
      details.append(map, street);
      canvas.tripPoints = trip.points;
      details.addEventListener('toggle', () => {
        if (details.open) draw(canvas, trip.points);
      });
    }
    const note = document.createElement('p');
    note.textContent = dateTime.format(trip.start) + ' → ' + dateTime.format(trip.end) + ' · ' + duration(trip.end - trip.start) +
      ' · ' + tripGpsStatus(trip);
    details.append(note);
    row.append(actions, details);
    list.append(row);
  }
}
function navigate() {
  const all = location.hash === '#fahrten';
  $('tracking').hidden = all;
  $('history').classList.toggle('only', all);
  $('history-title').textContent = all ? 'Meine Fahrten' : 'Letzte Fahrten';
  document.querySelectorAll('[data-nav]').forEach(link => {
    if (link.dataset.nav === (all ? 'fahrten' : 'fahrt')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  renderHistory();
}
function csvCell(value) {
  const text = String(value);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
function exportMessage(text) {
  const notice = $('export-feedback');
  notice.textContent = text;
  notice.hidden = !text;
}
function downloadExport(file, filename) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function exportExcel(share) {
  exportMessage('');
  const trips = read(localStorage, historyKey, []);
  if (!trips.length) return;
  let file;
  try {
    file = createTripWorkbook(trips);
  } catch {
    exportMessage('Die Excel-Datei konnte nicht erstellt werden. Du kannst deine Fahrten als CSV exportieren.');
    return;
  }
  if (share) {
    shareExcel(file);
  } else {
    downloadExport(file, file.name);
  }
}
async function shareExcel(file) {
  const data = { files: [file] };
  try {
    if (navigator.canShare?.(data)) {
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    exportMessage('Teilen ist gerade nicht möglich. Lade die Excel-Datei herunter und hänge sie in deiner Mail-App an.');
    return;
  }
  downloadExport(file, file.name);
  exportMessage('Die Excel-Datei wurde zum Download bereitgestellt. Du kannst sie in deiner Mail-App anhängen.');
}
$('excel-download').addEventListener('click', () => exportExcel(false));
$('excel-share').addEventListener('click', () => exportExcel(true));
$('export').addEventListener('click', () => {
  exportMessage('');
  const trips = read(localStorage, historyKey, []);
  const rows = [tripHeaders];
  for (const trip of trips) {
    const visitEnd = trip.visit?.end;
    rows.push([trip.project, dateTime.format(trip.start), dateTime.format(trip.end),
      trip.segments ? (trip.meters / 1000).toFixed(1).replace('.', ',') : '',
      duration(trip.end - trip.start), tripGpsStatus(trip),
      visitEnd == null ? '' : dateTime.format(visitEnd),
      visitEnd == null ? '' : duration(visitEnd - trip.end)]);
  }
  const file = new Blob(['\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  downloadExport(file, 'cruiser-reiseabrechnung.csv');
});
$('trip-form').addEventListener('submit', event => {
  event.preventDefault();
  if (active) stopTrip(true);
  else startTrip();
});
$('finish').addEventListener('click', () => {
  if (active) stopTrip(false);
  else if (openVisit) finishVisit();
});
project.addEventListener('input', () => project.setCustomValidity(''));
$('edit-form').addEventListener('submit', saveProjectName);
$('edit-cancel').addEventListener('click', () => editDialog.close());
$('delete-form').addEventListener('submit', deleteTrip);
$('delete-cancel').addEventListener('click', () => deleteDialog.close());
editProject.addEventListener('input', () => editProject.setCustomValidity(''));
window.addEventListener('hashchange', navigate);
window.addEventListener('storage', event => {
  if (event.key === historyKey || event.key === null) renderHistory();
});
$('live-map').addEventListener('click', () => showStreetMap(active || lastTrip));
document.addEventListener('visibilitychange', () => {
  requestWakeLock();
  retryStaleGPS();
});
new ResizeObserver(renderTrack).observe($('map'));
new ResizeObserver(() => {
  $('trip-list').querySelectorAll('details[open] canvas').forEach(canvas => draw(canvas, canvas.tripPoints));
}).observe($('trip-list'));
setInterval(() => {
  updateMetrics();
  retryStaleGPS();
}, 1000);
$('today').textContent = new Intl.DateTimeFormat('de-DE', { dateStyle: 'full' }).format(new Date());
if (active) {
  project.value = active.project;
  if (active.previousTripId && openVisit?.id === active.previousTripId) {
    try {
      saveVisitEnd(active.previousTripId, active.start);
    } catch {
      message('Der vorherige Termin konnte nicht gespeichert werden.');
    }
  }
  if (!active.end && navigator.geolocation) {
    active.interrupted = true;
    watchTrip();
  }
}
if (!active && openVisit) status('GPS pausiert');
updateControls();
if (active?.end) {
  $('action-text').textContent = 'Speichern erneut versuchen';
  status('Fahrt beendet', 'warning');
}
navigate();

function refreshOfflineState() {
  const state = $('offline-state');
  state.hidden = navigator.onLine && !offlineReady;
  state.textContent = navigator.onLine ? 'Offline bereit' : 'Offline';
}
window.addEventListener('online', refreshOfflineState);
window.addEventListener('offline', refreshOfflineState);
refreshOfflineState();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    offlineReady = true;
    refreshOfflineState();
  }).catch(() => {});
}
