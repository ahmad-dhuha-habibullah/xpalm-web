import React, { useEffect, useRef, useState, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import area from '@turf/area';
import centroid from '@turf/centroid';
import length from '@turf/length';
import shp from 'shpjs';
import { kml as kmlToGeoJson, gpx as gpxToGeoJson } from '@tmcw/togeojson';
import { SegoeIcon } from './SegoeIcon';

function extractPolygons(geojson) {
  if (!geojson) return [];
  if (geojson.type === 'FeatureCollection') {
    return (geojson.features || []).filter(
      (f) => f?.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
    );
  }
  if (geojson.type === 'Feature' && (geojson.geometry?.type === 'Polygon' || geojson.geometry?.type === 'MultiPolygon')) {
    return [geojson];
  }
  if (geojson.type === 'Polygon' || geojson.type === 'MultiPolygon') {
    return [{ type: 'Feature', properties: {}, geometry: geojson }];
  }
  return [];
}

function toKmlString(feature, name = 'XPalm Block') {
  const ring = feature?.geometry?.type === 'Polygon'
    ? feature.geometry.coordinates[0]
    : feature?.geometry?.coordinates?.[0]?.[0] || [];
  const coordsText = ring.map(([lon, lat]) => `${lon},${lat},0`).join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>${name}</name>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coordsText}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;
}

export function BlockMapStudio({
  activeBlock,
  onApplyGeometry,
  isUndocked = false,
  onUndock,
  onClose
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const vertexMarkersRef = useRef([]);

  const [basemap, setBasemap] = useState('satellite'); // 'satellite' | 'positron'
  const [terrain3d, setTerrain3d] = useState(false);
  const [drawingMode, setDrawingMode] = useState(false);
  const [drawCoords, setDrawCoords] = useState([]);
  const [activeFeature, setActiveFeature] = useState(() =>
    activeBlock?.geometry ? extractPolygons(activeBlock.geometry)[0] || null : null
  );
  const [multiFeatures, setMultiFeatures] = useState([]);
  const [metrics, setMetrics] = useState({
    area_ha: activeBlock?.area_ha || 0,
    perimeter_m: 0,
    latitude: activeBlock?.latitude || 0.97,
    longitude: activeBlock?.longitude || 101.45,
    altitude: activeBlock?.altitude || 50
  });
  const [elevLoading, setElevLoading] = useState(false);
  const [importError, setImportError] = useState('');

  const computeMetricsAndElevation = useCallback(async (feature) => {
    if (!feature) return;
    try {
      const aHa = area(feature) / 10000.0;
      const perimKm = length(feature, { units: 'kilometers' });
      const c = centroid(feature);
      const [lon, lat] = c.geometry.coordinates;
      const next = {
        area_ha: Number(aHa.toFixed(2)),
        perimeter_m: Math.round(perimKm * 1000),
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lon.toFixed(6)),
        altitude: metrics.altitude
      };
      setMetrics(next);
      setElevLoading(true);
      try {
        const resp = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`);
        const data = await resp.json();
        if (Array.isArray(data?.elevation) && Number.isFinite(data.elevation[0])) {
          setMetrics((prev) => ({ ...prev, altitude: Math.round(data.elevation[0]) }));
        }
      } catch {
        // offline fallback
      } finally {
        setElevLoading(false);
      }
    } catch {
      // ignore invalid geometry
    }
  }, [metrics.altitude]);

  // Initialize MapLibre
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const initLon = activeBlock?.longitude ?? 101.45;
    const initLat = activeBlock?.latitude ?? 0.97;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      center: [initLon, initLat],
      zoom: 13,
      style: {
        version: 8,
        sources: {
          satellite: {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            attribution: 'ESRI World Imagery'
          },
          positron: {
            type: 'raster',
            tiles: ['https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png'],
            tileSize: 256,
            attribution: 'Carto Positron'
          },
          terrainDem: {
            type: 'raster-dem',
            tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{y}/{x}.png'],
            tileSize: 256,
            encoding: 'terrarium',
            maxzoom: 14
          },
          blockPoly: {
            type: 'geojson',
            data: activeFeature || { type: 'FeatureCollection', features: [] }
          },
          drawLine: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
          }
        },
        layers: [
          { id: 'satellite-layer', type: 'raster', source: 'satellite', layout: { visibility: 'visible' } },
          { id: 'positron-layer', type: 'raster', source: 'positron', layout: { visibility: 'none' } },
          {
            id: 'block-fill',
            type: 'fill',
            source: 'blockPoly',
            paint: { 'fill-color': '#2d7a22', 'fill-opacity': 0.28 }
          },
          {
            id: 'block-outline',
            type: 'line',
            source: 'blockPoly',
            paint: { 'line-color': '#ea580c', 'line-width': 2.5 }
          },
          {
            id: 'draw-line-layer',
            type: 'line',
            source: 'drawLine',
            paint: { 'line-color': '#f97316', 'line-width': 2, 'line-dasharray': [2, 2] }
          }
        ]
      }
    });

    map.addControl(new maplibregl.NavigationControl(), 'top-right');
    mapRef.current = map;

    return () => {
      vertexMarkersRef.current.forEach((m) => m.remove());
      vertexMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync basemap & 3D terrain
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    map.setLayoutProperty('satellite-layer', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
    map.setLayoutProperty('positron-layer', 'visibility', basemap === 'positron' ? 'visible' : 'none');
    if (terrain3d) {
      map.setTerrain({ source: 'terrainDem', exaggeration: 1.5 });
      map.easeTo({ pitch: 45 });
    } else {
      map.setTerrain(null);
      map.easeTo({ pitch: 0 });
    }
  }, [basemap, terrain3d]);

  // Sync activeFeature to map source + draggable vertex markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const applyFeatureToMap = () => {
      const src = map.getSource('blockPoly');
      if (src) {
        src.setData(activeFeature || { type: 'FeatureCollection', features: [] });
      }
      vertexMarkersRef.current.forEach((m) => m.remove());
      vertexMarkersRef.current = [];

      if (activeFeature?.geometry?.type === 'Polygon') {
        const ring = activeFeature.geometry.coordinates[0] || [];
        for (let i = 0; i < ring.length - 1; i++) {
          const el = document.createElement('div');
          el.className = 'w-3 h-3 rounded-full bg-[#ea580c] border-2 border-white shadow cursor-move';
          const marker = new maplibregl.Marker({ element: el, draggable: true })
            .setLngLat(ring[i])
            .addTo(map);
          marker.on('dragend', () => {
            const lngLat = marker.getLngLat();
            const nextRing = ring.map((pt, idx) =>
              idx === i ? [lngLat.lng, lngLat.lat] : pt
            );
            if (i === 0 && nextRing.length > 1) {
              nextRing[nextRing.length - 1] = [lngLat.lng, lngLat.lat];
            }
            const updated = {
              ...activeFeature,
              geometry: { type: 'Polygon', coordinates: [nextRing] }
            };
            setActiveFeature(updated);
            computeMetricsAndElevation(updated);
          });
          vertexMarkersRef.current.push(marker);
        }
      }
    };

    if (map.isStyleLoaded()) applyFeatureToMap();
    else map.once('load', applyFeatureToMap);
  }, [activeFeature, computeMetricsAndElevation]);

  // Handle drawing clicks
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = drawingMode ? 'crosshair' : '';

    const onClick = (e) => {
      if (!drawingMode) return;
      const pt = [Number(e.lngLat.lng.toFixed(6)), Number(e.lngLat.lat.toFixed(6))];
      setDrawCoords((prev) => {
        const next = [...prev, pt];
        const src = map.getSource('drawLine');
        if (src) {
          src.setData({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: next }
          });
        }
        return next;
      });
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [drawingMode]);

  const finishDrawing = () => {
    if (drawCoords.length < 3) {
      setDrawingMode(false);
      setDrawCoords([]);
      return;
    }
    const ring = [...drawCoords, drawCoords[0]];
    const feat = {
      type: 'Feature',
      properties: { name: activeBlock?.name || 'Drawn Block' },
      geometry: { type: 'Polygon', coordinates: [ring] }
    };
    setActiveFeature(feat);
    setDrawingMode(false);
    setDrawCoords([]);
    const src = mapRef.current?.getSource('drawLine');
    if (src) src.setData({ type: 'FeatureCollection', features: [] });
    computeMetricsAndElevation(feat);
  };

  const fitMapToFeature = (feat) => {
    const map = mapRef.current;
    if (!map || !feat?.geometry) return;
    const coords =
      feat.geometry.type === 'Polygon'
        ? feat.geometry.coordinates[0]
        : feat.geometry.coordinates.flat(2);
    if (!coords.length) return;
    const bounds = coords.reduce(
      (b, c) => b.extend(c),
      new maplibregl.LngLatBounds(coords[0], coords[0])
    );
    map.fitBounds(bounds, { padding: 48, duration: 600 });
  };

  const handleImportFiles = async (fileList) => {
    setImportError('');
    const file = fileList?.[0];
    if (!file) return;
    const name = file.name.toLowerCase();
    try {
      let gj = null;
      if (name.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        gj = await shp(buf);
      } else if (name.endsWith('.geojson') || name.endsWith('.json')) {
        const txt = await file.text();
        gj = JSON.parse(txt);
      } else if (name.endsWith('.kml')) {
        const txt = await file.text();
        const dom = new DOMParser().parseFromString(txt, 'text/xml');
        gj = kmlToGeoJson(dom);
      } else if (name.endsWith('.gpx')) {
        const txt = await file.text();
        const dom = new DOMParser().parseFromString(txt, 'text/xml');
        gj = gpxToGeoJson(dom);
      } else {
        setImportError('Unsupported GIS format. Upload .zip (Shapefile), .geojson, .kml, or .gpx.');
        return;
      }

      const polys = extractPolygons(gj);
      if (!polys.length) {
        setImportError('No Polygon or MultiPolygon features found in uploaded file.');
        return;
      }
      setMultiFeatures(polys);
      setActiveFeature(polys[0]);
      fitMapToFeature(polys[0]);
      computeMetricsAndElevation(polys[0]);
    } catch (err) {
      setImportError(`GIS import failed: ${err.message}`);
    }
  };

  const downloadFile = (content, filename, mime) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
          <SegoeIcon name="Map" className="text-base text-[#2d7a22]" />
          <span>Geospatial Block Map Studio</span>
          {activeBlock && (
            <span className="font-mono text-[13px] bg-white px-2 py-0.5 rounded border border-[#d5ddd3]">
              {activeBlock.code} - {activeBlock.name}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isUndocked && onUndock && (
            <button onClick={onUndock} className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5">
              <SegoeIcon name="ExternalLink" className="text-sm" /> Undock
            </button>
          )}
          {onClose && (
            <button onClick={onClose} className="ws-btn px-2.5 py-1 text-[13px]">
              Close
            </button>
          )}
        </div>
      </div>

      {/* Map Toolbar */}
      <div className="ws-bevel-toolbar px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[13px] shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setBasemap('satellite')}
            className={`px-2.5 py-1 text-[13px] flex items-center gap-1.5 ${basemap === 'satellite' ? 'ws-btn-primary' : 'ws-btn'}`}
          >
            <SegoeIcon name="Layers" className="text-sm" /> Satellite
          </button>
          <button
            onClick={() => setBasemap('positron')}
            className={`px-2.5 py-1 text-[13px] ${basemap === 'positron' ? 'ws-btn-primary' : 'ws-btn'}`}
          >
            Light Map
          </button>
          <button
            onClick={() => setTerrain3d((t) => !t)}
            className={`px-2.5 py-1 text-[13px] flex items-center gap-1.5 ${terrain3d ? 'ws-btn-orange' : 'ws-btn'}`}
          >
            <SegoeIcon name="Mountain" className="text-sm" /> 3D Terrain
          </button>

          <span className="h-4 w-px bg-slate-300 mx-1" />

          {!drawingMode ? (
            <button
              onClick={() => {
                setDrawCoords([]);
                setDrawingMode(true);
              }}
              className="ws-btn px-3 py-1 text-[13px] font-semibold flex items-center gap-1.5 text-[#1d5415]"
            >
              <SegoeIcon name="PenTool" className="text-sm" /> Draw Polygon
            </button>
          ) : (
            <button onClick={finishDrawing} className="ws-btn-orange px-3 py-1 text-[13px] font-semibold">
              Finish Polygon ({drawCoords.length} pts)
            </button>
          )}

          <label className="ws-btn px-3 py-1 text-[13px] cursor-pointer flex items-center gap-1.5">
            <SegoeIcon name="Upload" className="text-sm" />
            <span>Import GIS (.zip/.geojson/.kml/.gpx)</span>
            <input
              type="file"
              accept=".zip,.geojson,.json,.kml,.gpx"
              onChange={(e) => handleImportFiles(e.target.files)}
              className="hidden"
            />
          </label>

          {activeFeature && (
            <>
              <button
                onClick={() =>
                  downloadFile(
                    JSON.stringify(activeFeature, null, 2),
                    `${activeBlock?.code || 'block'}.geojson`,
                    'application/geo+json'
                  )
                }
                className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5"
              >
                <SegoeIcon name="Download" className="text-sm" /> GeoJSON
              </button>
              <button
                onClick={() =>
                  downloadFile(
                    toKmlString(activeFeature, activeBlock?.name),
                    `${activeBlock?.code || 'block'}.kml`,
                    'application/vnd.google-earth.kml+xml'
                  )
                }
                className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5"
              >
                <SegoeIcon name="Download" className="text-sm" /> KML
              </button>
              <button
                onClick={() => {
                  setActiveFeature(null);
                  setMultiFeatures([]);
                }}
                className="ws-btn px-2.5 py-1 text-[13px] text-red-700"
                title="Clear Polygon"
              >
                <SegoeIcon name="Trash2" className="text-sm" />
              </button>
            </>
          )}
        </div>

        {multiFeatures.length > 1 && (
          <select
            onChange={(e) => {
              const f = multiFeatures[Number(e.target.value)];
              setActiveFeature(f);
              fitMapToFeature(f);
              computeMetricsAndElevation(f);
            }}
            className="bg-white border border-[#b5bfb1] rounded px-2 py-1 text-[13px]"
          >
            {multiFeatures.map((f, i) => (
              <option key={i} value={i}>
                Feature #{i + 1} {f.properties?.name || f.properties?.NAME || ''}
              </option>
            ))}
          </select>
        )}
      </div>

      {importError && (
        <div className="bg-red-50 border-b border-red-300 px-3 py-1.5 text-[13px] text-red-800">{importError}</div>
      )}

      {/* Map + Geodesic Metrics */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-4 min-h-[380px]">
        <div
          className="lg:col-span-3 relative min-h-[360px]"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleImportFiles(e.dataTransfer.files);
          }}
        >
          <div ref={mapContainerRef} className="w-full h-full min-h-[360px]" />
          {drawingMode && (
            <div className="absolute top-3 left-3 bg-[#1d5415]/90 text-white px-3 py-1.5 rounded text-[13px] shadow">
              Click map to place vertices. Click <b>Finish Polygon</b> when done.
            </div>
          )}
        </div>

        <div className="border-l border-[#b5bfb1] bg-[#f4f6f2] p-3 flex flex-col justify-between gap-3 text-[13px]">
          <div className="space-y-2.5">
            <div className="font-bold text-slate-800 border-b border-[#c5cec1] pb-1">
              Geodesic &amp; Topographic Summary
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono">
              <div className="bg-white border border-[#c5cec1] rounded p-2">
                <div className="text-[13px] text-slate-500">Area (ha)</div>
                <div className="text-sm font-bold text-[#2d7a22]">{metrics.area_ha}</div>
              </div>
              <div className="bg-white border border-[#c5cec1] rounded p-2">
                <div className="text-[13px] text-slate-500">Perimeter (m)</div>
                <div className="text-sm font-bold text-slate-800">{metrics.perimeter_m}</div>
              </div>
              <div className="bg-white border border-[#c5cec1] rounded p-2">
                <div className="text-[13px] text-slate-500">Centroid Lat</div>
                <div className="text-[13px] font-bold">{metrics.latitude}</div>
              </div>
              <div className="bg-white border border-[#c5cec1] rounded p-2">
                <div className="text-[13px] text-slate-500">Centroid Lon</div>
                <div className="text-[13px] font-bold">{metrics.longitude}</div>
              </div>
            </div>
            <div className="bg-white border border-[#c5cec1] rounded p-2 font-mono flex items-center justify-between">
              <div>
                <div className="text-[13px] text-slate-500">Altitude (m a.s.l.)</div>
                <div className="text-sm font-bold text-[#ea580c]">{metrics.altitude} m</div>
              </div>
              {elevLoading && <SegoeIcon name="Loader2" className="text-base animate-spin text-slate-400" />}
            </div>
            <div className="text-[13px] text-slate-600 leading-relaxed">
              Drag any orange vertex marker on the map to reshape the block boundary and recalculate geodesic area &amp; elevation.
            </div>
          </div>

          <button
            onClick={() =>
              onApplyGeometry?.({
                geometry: activeFeature,
                area_ha: metrics.area_ha,
                latitude: metrics.latitude,
                longitude: metrics.longitude,
                altitude: metrics.altitude
              })
            }
            className="ws-btn-primary w-full py-2.5 text-[13px] font-semibold flex items-center justify-center gap-2"
          >
            <SegoeIcon name="CheckCircle2" className="text-base" />
            Apply Geometry to Block &amp; Sync Parameters
          </button>
        </div>
      </div>
    </div>
  );
}
