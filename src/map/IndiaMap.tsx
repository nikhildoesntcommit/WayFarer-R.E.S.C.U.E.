import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { IndiaData } from './data/loader';
import { assetUrl } from '../utils/url';
import { COLOURS } from '../theme';
import { hazardColours, type Overlay } from './overlay';

const INDIA_BOUNDS: [[number, number], [number, number]] = [[67.5, 6.0], [98.0, 37.8]];
/** everything that is not India, sea and neighbours alike */
const OUTSIDE = '#DFE7F0', LAND = '#FBFCFD', BORDER = '#C9D1DC', RIVER = '#7FAEE6', ROAD = '#8E99A8';
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

interface Props {
  data: IndiaData;
  pin?: { lat: number; lon: number } | null;
  overlay?: Overlay | null;
  kind?: 'earthquake' | 'flood' | 'cyclone';
  onPick?: (lat: number, lon: number) => void;
  /** frame the overlay when it changes */
  fitOverlay?: boolean;
  onUnavailable?: (reason: string) => void;
  /** animated replay: show only cells the hazard has reached by this many seconds after the alert (null = show everything) */
  clockS?: number | null;
  /** cyclone: planned track and the eye with its gale-force radius */
  track?: { lat: number; lon: number }[] | null;
  eye?: { lat: number; lon: number; radiusKm: number } | null;
}

function circle(lat: number, lon: number, rKm: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const ring: GeoJSON.Position[] = [];
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * 2 * Math.PI;
    ring.push([lon + (rKm * Math.sin(a)) / (111.195 * Math.cos((lat * Math.PI) / 180)), lat + (rKm * Math.cos(a)) / 111.195]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

/** Offline vector map of India (no tiles, no glyph server): outline, states, roads, rivers, towns and the hazard overlay. */
export function IndiaMap({ data, pin, overlay, kind, onPick, fitOverlay, onUnavailable, clockS = null, track = null, eye = null }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const labels = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const trackRef = useRef(track);
  trackRef.current = track;
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const nameRef = useRef<() => void>(() => undefined);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  useEffect(() => {
    if (!host.current) return;
    let m: maplibregl.Map;
    const { quake, wind, water } = hazardColours();
    try {
      m = new maplibregl.Map({
        container: host.current,
        style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': OUTSIDE } }] },
        bounds: INDIA_BOUNDS,
        fitBoundsOptions: { padding: 12 },
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        maxBounds: [[55, -2], [110, 45]],
      });
    } catch {
      // (MapLibre's own message is a block of JSON about the canvas: nothing a person can use)
      onUnavailable?.('This device or browser cannot draw the map, because its 3D graphics (WebGL) are switched off.');
      return;
    }
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.on('error', (ev) => {
      const msg = String((ev as { error?: Error }).error?.message ?? '');
      if (/webgl/i.test(msg)) onUnavailable?.('This device or browser cannot draw the map, because its 3D graphics (WebGL) are switched off.');
    });
    m.on('load', () => {
      m.addSource('admin0', { type: 'geojson', data: assetUrl('data/india-admin0.geojson') });
      m.addSource('admin1', { type: 'geojson', data: assetUrl('data/india-admin1.geojson') });
      m.addSource('rivers', { type: 'geojson', data: data.rivers as unknown as GeoJSON.FeatureCollection });
      m.addSource('roads', { type: 'geojson', data: data.roads as unknown as GeoJSON.FeatureCollection });
      m.addSource('towns', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: data.shelters.map((s) => ({ type: 'Feature', properties: { name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) },
      });
      m.addSource('cells', { type: 'geojson', data: EMPTY });
      m.addSource('contours', { type: 'geojson', data: EMPTY });
      m.addSource('track', { type: 'geojson', data: EMPTY });
      m.addSource('eye', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'admin0-fill', type: 'fill', source: 'admin0', paint: { 'fill-color': LAND } });
      m.addLayer({
        id: 'cells-fill', type: 'fill', source: 'cells',
        paint: {
          // no outline round each cell: the area reads as one surface, not as a grid
          'fill-antialias': false,
          'fill-opacity': 0.9,
          'fill-color': [
            'case',
            ['==', ['get', 'band'], 10], water[2]!,
            ['match', ['get', 'kind'],
              'earthquake', ['step', ['get', 'band'], quake[0]!, 1, quake[1]!, 2, quake[2]!, 3, quake[3]!, 4, quake[4]!, 5, quake[5]!],
              'flood', ['step', ['get', 'band'], water[0]!, 2, water[1]!, 3, water[2]!, 4, water[3]!],
              ['step', ['get', 'band'], wind[0]!, 1, wind[1]!, 2, wind[2]!, 3, wind[3]!]],
          ],
        },
      });
      m.addLayer({ id: 'admin1-line', type: 'line', source: 'admin1', paint: { 'line-color': BORDER, 'line-width': 1 } });
      m.addLayer({ id: 'rivers', type: 'line', source: 'rivers', paint: { 'line-color': RIVER, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 8, 2] } });
      m.addLayer({ id: 'roads', type: 'line', source: 'roads', paint: { 'line-color': ROAD, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 8, 1.6] } });
      m.addLayer({ id: 'contours', type: 'line', source: 'contours', paint: { 'line-color': COLOURS.vermillion, 'line-width': 1, 'line-opacity': 0.55 } });
      m.addLayer({ id: 'eye-fill', type: 'fill', source: 'eye', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': COLOURS.vermillion, 'fill-opacity': 0.12 } });
      m.addLayer({ id: 'eye-line', type: 'line', source: 'eye', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': COLOURS.vermillion, 'line-width': 1.5 } });
      m.addLayer({ id: 'track-line', type: 'line', source: 'track', paint: { 'line-color': COLOURS.ink, 'line-width': 1.6, 'line-dasharray': [2, 2] } });
      m.addLayer({ id: 'eye-dot', type: 'circle', source: 'eye', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': COLOURS.ink, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'admin0-line', type: 'line', source: 'admin0', paint: { 'line-color': COLOURS.ink, 'line-width': 1.2 } });
      m.addLayer({ id: 'towns', type: 'circle', source: 'towns', paint: { 'circle-radius': 2.2, 'circle-color': COLOURS.inkSoft } });
      setReady(true);
    });
    m.on('click', (e) => onPickRef.current?.(e.lngLat.lat, e.lngLat.lng));

    // Town names as DOM labels, because the offline style has no glyph server. The larger towns first, and only where a
    // name has room: they are chosen again whenever the map has moved.
    const towns = [...data.shelters].sort((a, b) => b.population - a.population);
    const name = () => {
      labels.current.forEach((l) => l.remove());
      labels.current = [];
      const { clientWidth: W, clientHeight: H } = m.getContainer();
      const taken: [number, number, number, number][] = [];
      const p = pinRef.current ? m.project([pinRef.current.lon, pinRef.current.lat]) : null;
      if (p) taken.push([p.x - 12, p.y - 12, p.x + 12, p.y + 12]);
      const most = Math.round((W * H) / 26_000);
      for (const t of towns) {
        if (labels.current.length >= most) break;
        const q = m.project([t.lon, t.lat]), w = 6.6 * t.name.length + 10;
        if (q.x < 4 || q.y < 10 || q.x + w > W || q.y > H - 8) continue;
        const box: [number, number, number, number] = [q.x - 4, q.y - 11, q.x + w, q.y + 11];
        if (taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
        taken.push(box);
        const el = document.createElement('span');
        el.className = 'map-town';
        el.textContent = t.name;
        labels.current.push(new maplibregl.Marker({ element: el, anchor: 'left', offset: [6, 0] }).setLngLat([t.lon, t.lat]).addTo(m));
      }
    };
    m.on('moveend', name);
    m.on('resize', name);
    name();
    nameRef.current = name;
    return () => {
      labels.current.forEach((l) => l.remove());
      labels.current = [];
      marker.current?.remove();
      marker.current = null;
      m.remove();
      map.current = null;
      setReady(false);
    };
    // the data object is stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // pin
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    nameRef.current();
    if (!pin) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const el = document.createElement('div');
      el.className = 'map-pin';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Origin');
      marker.current = new maplibregl.Marker({ element: el }).setLngLat([pin.lon, pin.lat]).addTo(m);
    } else marker.current.setLngLat([pin.lon, pin.lat]);
  }, [pin, ready]);

  // overlay
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const cells = (m.getSource('cells') as maplibregl.GeoJSONSource | undefined);
    const lines = (m.getSource('contours') as maplibregl.GeoJSONSource | undefined);
    if (!cells || !lines) return;
    if (!overlay) {
      cells.setData(EMPTY);
      lines.setData(EMPTY);
      return;
    }
    cells.setData({ ...overlay.cells, features: overlay.cells.features.map((f) => ({ ...f, properties: { ...f.properties, kind } })) });
    lines.setData(overlay.contours);
    if (fitOverlay && overlay.cells.features.length > 0) {
      const b = new maplibregl.LngLatBounds();
      for (const f of overlay.cells.features) for (const p of f.geometry.coordinates[0]!) b.extend(p as [number, number]);
      if (clockS !== null) for (const p of trackRef.current ?? []) b.extend([p.lon, p.lat]);
      m.fitBounds(b, { padding: 40, maxZoom: 8, duration: 0 });
    }
    // clockS is read only to decide whether to include the track in the fit; re-running every clock tick would refit the camera 60 times a second
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay, ready, kind, fitOverlay]);

  // animated replay: reveal cells by arrival time, hide the final contour lines while it runs
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setFilter('cells-fill', clockS === null ? null : ['<=', ['get', 't'], clockS]);
    m.setLayoutProperty('contours', 'visibility', clockS === null ? 'visible' : 'none');
  }, [clockS, ready, overlay]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const t = m.getSource('track') as maplibregl.GeoJSONSource | undefined;
    t?.setData(track && track.length > 1 ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: track.map((p) => [p.lon, p.lat]) } } : EMPTY);
  }, [track, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const e = m.getSource('eye') as maplibregl.GeoJSONSource | undefined;
    e?.setData(
      eye
        ? { type: 'FeatureCollection', features: [...(eye.radiusKm > 0 ? [circle(eye.lat, eye.lon, eye.radiusKm)] : []), { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [eye.lon, eye.lat] } }] }
        : EMPTY,
    );
  }, [eye, ready]);

  return (
    <div className="map-box">
      <div ref={host} className="india-map" data-testid="india-map" data-ready={ready ? '1' : '0'} />
      {ready ? (
        <div className="zoom-ctl" role="group" aria-label="Zoom">
          <button type="button" className="btn small" onClick={() => map.current?.zoomIn()} aria-label="Zoom in">+</button>
          <button type="button" className="btn small" onClick={() => map.current?.zoomOut()} aria-label="Zoom out">−</button>
        </div>
      ) : null}
      {overlay ? (
        <div className="map-key" aria-label="Legend">
          <span>{overlay.legend.title}</span>
          <ul>{overlay.legend.items.map((i) => <li key={i.label}><i style={{ background: i.colour }} />{i.label}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}
