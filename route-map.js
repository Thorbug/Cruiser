'use strict';

const mapDialog = document.getElementById('route-dialog');
const mapNotice = document.getElementById('route-map-notice');
let streetMap;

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
  if (navigator.onLine) {
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(streetMap);
    tiles.on('tileerror', () => { mapNotice.hidden = false; });
  }

  for (const section of routeSections(points)) {
    L.polyline(section.coordinates, {
      color: section.estimated ? '#a55918' : '#216947',
      weight: 5,
      dashArray: section.estimated ? '6 7' : undefined
    }).addTo(streetMap);
  }

  const first = [points[0].lat, points[0].lon];
  const lastPoint = points.at(-1);
  const last = [lastPoint.lat, lastPoint.lon];
  L.circleMarker(first, { radius: 5, color: '#216947', fillOpacity: 1 }).bindTooltip('Beginn der GPS-Spur').addTo(streetMap);
  if (points.length > 1) {
    L.circleMarker(last, { radius: 5, color: '#216947', fillOpacity: 1 }).bindTooltip('Ende der GPS-Spur').addTo(streetMap);
  }
  streetMap.fitBounds(points.map(point => [point.lat, point.lon]), { padding: [28, 28], maxZoom: 17 });
}

document.getElementById('route-close').addEventListener('click', () => mapDialog.close());
mapDialog.addEventListener('close', () => {
  streetMap?.remove();
  streetMap = null;
});
