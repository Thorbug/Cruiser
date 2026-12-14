'use strict';

const mapDialog = document.getElementById('route-dialog');
const mapNotice = document.getElementById('route-map-notice');
let streetMap;
const liveContainer = document.getElementById('live-street-map');
const liveNotice = document.getElementById('live-map-notice');
let liveStreetMap;
let liveRoute;
let liveTiles;
let lastLivePoint;
let wasFollowing;

function googleMapsURL(points) {
  const coordinates = point => point.lat.toFixed(6) + ',' + point.lon.toFixed(6);
  if (points.length === 1) {
    return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: coordinates(points[0]) });
  }
  const last = points.length - 1;
  const parameters = new URLSearchParams({
    api: '1',
    origin: coordinates(points[0]),
    destination: coordinates(points[last]),
    travelmode: 'driving'
  });
  const waypointCount = Math.min(3, points.length - 2);
  if (waypointCount) {
    const waypoints = Array.from({ length: waypointCount }, (_, index) =>
      coordinates(points[Math.round((index + 1) * last / (waypointCount + 1))]));
    parameters.set('waypoints', waypoints.join('|'));
  }
  return 'https://www.google.com/maps/dir/?' + parameters;
}

function routeSections(points) {
  const sections = [];
  let measured = [];
  points.forEach((point, index) => {
    const coordinate = [point.lat, point.lon];
    if (!index || point.break || point.estimated) {
      if (measured.length > 1) sections.push({ coordinates: measured });
      if (point.estimated) sections.push({ coordinates: [measured.at(-1), coordinate], estimated: true });
      measured = [];
    }
    measured.push(coordinate);
  });
  if (measured.length > 1) sections.push({ coordinates: measured });
  return sections;
}

function streetTiles(map, notice) {
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  tiles.on('tileerror', () => { notice.hidden = false; });
  return tiles.addTo(map);
}
function drawStreetRoute(layer, points) {
  for (const section of routeSections(points)) {
    L.polyline(section.coordinates, {
      color: section.estimated ? '#a55918' : '#216947',
      weight: 5,
      dashArray: section.estimated ? '6 7' : undefined
    }).addTo(layer);
  }

  const first = [points[0].lat, points[0].lon];
  const lastPoint = points.at(-1);
  const last = [lastPoint.lat, lastPoint.lon];
  L.circleMarker(first, { radius: 5, color: '#216947', fillOpacity: 1 }).bindTooltip('Beginn der GPS-Spur').addTo(layer);
  if (points.length > 1) {
    L.circleMarker(last, { radius: 6, color: '#216947', fillOpacity: 1 }).bindTooltip('Letzter GPS-Punkt').addTo(layer);
  }
}
function refreshLiveTiles() {
  if (!liveStreetMap) return;
  liveNotice.hidden = navigator.onLine;
  if (navigator.onLine && !liveTiles) {
    liveTiles = streetTiles(liveStreetMap, liveNotice);
  } else if (!navigator.onLine && liveTiles) {
    liveTiles.remove();
    liveTiles = null;
  }
}
function renderLiveStreetMap(points, following) {
  if (!points.length || typeof L === 'undefined') {
    liveStreetMap?.remove();
    liveStreetMap = liveTiles = lastLivePoint = null;
    liveContainer.hidden = liveNotice.hidden = true;
    return false;
  }
  liveContainer.hidden = false;
  if (!liveStreetMap) {
    liveStreetMap = L.map(liveContainer, { preferCanvas: true, maxZoom: 19, scrollWheelZoom: false });
    liveRoute = L.layerGroup().addTo(liveStreetMap);
    refreshLiveTiles();
  }
  liveStreetMap.invalidateSize({ pan: false });
  const last = points.at(-1);
  if (last !== lastLivePoint || following !== wasFollowing) {
    liveRoute.clearLayers();
    drawStreetRoute(liveRoute, points);
    if (following) {
      liveStreetMap.setView([last.lat, last.lon], liveStreetMap.getZoom() ?? 16, { animate: false });
    } else {
      liveStreetMap.fitBounds(points.map(point => [point.lat, point.lon]), { padding: [24, 24], maxZoom: 17 });
    }
    lastLivePoint = last;
    wasFollowing = following;
  }
  return true;
}
window.addEventListener('online', refreshLiveTiles);
window.addEventListener('offline', refreshLiveTiles);

function showStreetMap(trip) {
  const points = trip.points;
  if (!points.length) return;
  document.getElementById('google-maps').href = googleMapsURL(points);
  document.getElementById('google-maps-note').hidden = points.length < 2;
  document.getElementById('route-estimate-note').hidden = !trip.estimatedMeters;
  document.getElementById('route-gap-note').hidden = !trip.gaps;
  mapNotice.hidden = navigator.onLine;
  mapDialog.showModal();

  streetMap = L.map('street-map', { preferCanvas: true, minZoom: 1, maxZoom: 19, scrollWheelZoom: false });
  if (navigator.onLine) streetTiles(streetMap, mapNotice);
  drawStreetRoute(streetMap, points);
  streetMap.fitBounds(points.map(point => [point.lat, point.lon]), { padding: [28, 28], maxZoom: 17 });
}

document.getElementById('route-close').addEventListener('click', () => mapDialog.close());
mapDialog.addEventListener('close', () => {
  streetMap?.remove();
  streetMap = null;
});
