import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  Building2,
  Compass,
  Crosshair,
  Eye,
  Layers,
  MapPin,
  Mountain,
  RotateCcw,
} from 'lucide-react';
import {
  BasemapStyle,
  BlastEffects,
  LayerVisibility,
  LngLat,
  MapInteractionMode,
  SimulationParams,
  TimeSnapshot,
} from '../types/simulation';
import {
  createFalloutPlumeRing,
  createGeodesicCircleRing,
  formatDistanceKm,
} from '../physics/nuclearModel';
import { ExplosionThreeLayer } from '../map/ExplosionThreeLayer';
import { useLanguage } from '../i18n/LanguageContext';

interface BlastMapProps {
  params: SimulationParams;
  effects: BlastEffects;
  snapshot: TimeSnapshot;
  layers: LayerVisibility;
  isPlaying: boolean;
  compareEffects: BlastEffects | null;
  compareLabel: string | null;
  observerPoint: LngLat | null;
  observerDistanceKm: number | null;
  interactionMode: MapInteractionMode;
  basemap: BasemapStyle;
  cameraPresetTrigger: number;
  onChangeInteractionMode: (mode: MapInteractionMode) => void;
  onChangeBasemap: (style: BasemapStyle) => void;
  onEpicenterChange: (coords: LngLat) => void;
  onObserverChange: (coords: LngLat) => void;
  onEnableBuildings3d: () => void;
}

const CARTO_API_KEY = import.meta.env.VITE_CARTO_API_KEY?.trim() ?? '';

function computeIdealZoom(lat: number, fitRadiusKm: number): number {
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const targetMetersPerPixel = (Math.max(0.9, fitRadiusKm) * 1000 * 2.2) / 520;
  const zoom = Math.log2((156543.03392 * cosLat) / targetMetersPerPixel);
  return Math.min(14.5, Math.max(2.6, zoom));
}

function buildZoneGeoJSON(
  epicenter: LngLat,
  effects: BlastEffects,
  layers: LayerVisibility,
  snapshot: TimeSnapshot
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];

  // Order from largest to smallest so inner zones paint crisply on top
  const orderedZones = [...effects.zones].sort((a, b) => b.radiusKm - a.radiusKm);
  for (const z of orderedZones) {
    if (!layers[z.id]) continue;
    const ring = createGeodesicCircleRing(epicenter, z.radiusKm, 96);
    features.push({
      type: 'Feature',
      properties: {
        id: z.id,
        color: z.color,
        fillOpacity: z.fillOpacity,
        lineWidth: z.id === 'fireball' ? 2.2 : 1.5,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
    });
  }

  // Surface crater dark scorched disc (surface / ground-contact bursts only)
  if (layers.cloud3d && snapshot.craterOpacity > 0.05 && snapshot.craterRadiusKm > 0) {
    const craterRing = createGeodesicCircleRing(epicenter, snapshot.craterRadiusKm, 64);
    features.push({
      type: 'Feature',
      properties: {
        id: 'surface-crater',
        color: '#1c1412',
        fillOpacity: 0.72 * snapshot.craterOpacity,
        lineWidth: 1.6,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [craterRing],
      },
    });
  }

  // Live animated 2D shockwave ground Mach ring (appears only after air shock hits ground!)
  if (layers.shockwave3d && snapshot.shockwaveVisible && snapshot.groundMachRingRadiusKm > 0.05) {
    const shockRing = createGeodesicCircleRing(
      epicenter,
      snapshot.groundMachRingRadiusKm,
      96
    );
    features.push({
      type: 'Feature',
      properties: {
        id: 'shockwave-live',
        color: '#e0f2fe',
        fillOpacity: 0.0,
        lineWidth: 2.5,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [shockRing],
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

function buildCompareGeoJSON(
  epicenter: LngLat,
  compareEffects: BlastEffects | null
): GeoJSON.FeatureCollection {
  if (!compareEffects) return { type: 'FeatureCollection', features: [] };
  const targetIds: Array<'fireball' | 'moderateBlast' | 'thermal' | 'lightBlast'> = [
    'lightBlast',
    'thermal',
    'moderateBlast',
    'fireball',
  ];
  const features: GeoJSON.Feature[] = [];
  for (const id of targetIds) {
    const z = compareEffects.zones.find((item) => item.id === id);
    if (!z) continue;
    features.push({
      type: 'Feature',
      properties: {
        id: `compare-${id}`,
        lineWidth: id === 'moderateBlast' ? 2.2 : 1.4,
      },
      geometry: {
        type: 'LineString',
        coordinates: createGeodesicCircleRing(epicenter, z.radiusKm, 84),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

function buildFalloutGeoJSON(
  params: SimulationParams,
  effects: BlastEffects,
  layers: LayerVisibility,
  snapshot: TimeSnapshot
): GeoJSON.FeatureCollection {
  if (!layers.fallout || effects.falloutZones.length === 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  // Display full projected plume dimly at t=0..180s or growing dynamically with timeline
  const progress = Math.max(0.28, snapshot.falloutProgress);
  const ordered = [...effects.falloutZones].reverse(); // Low -> Med -> High
  const features: GeoJSON.Feature[] = ordered.map((fz, i) => ({
    type: 'Feature',
    properties: {
      id: fz.id,
      color: fz.color,
      fillOpacity: 0.12 + i * 0.09,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        createFalloutPlumeRing(
          params.epicenter,
          fz.downwindLengthKm,
          fz.maxWidthKm,
          params.windDirectionDeg,
          effects.fireballRadiusKm,
          progress
        ),
      ],
    },
  }));
  return { type: 'FeatureCollection', features };
}

function buildObserverLineGeoJSON(
  epicenter: LngLat,
  observer: LngLat | null
): GeoJSON.FeatureCollection {
  if (!observer) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [epicenter.lng, epicenter.lat],
            [observer.lng, observer.lat],
          ],
        },
      },
    ],
  };
}

function ensureBuildingLodLayers(map: maplibregl.Map, visible: boolean) {
  // Clean up legacy single-layer ID if left over after hot module reload
  if (map.getLayer('layer-3d-buildings')) {
    map.removeLayer('layer-3d-buildings');
  }

  // Hide built-in CARTO 3D/pseudo-3D building layers permanently, and hide CARTO 2D footprints
  // while our 3D LOD buildings are ON so mismatched OSM outlines never double-render underneath!
  const styleLayers = map.getStyle()?.layers ?? [];
  for (const layer of styleLayers) {
    if (
      layer.id === 'layer-3d-buildings-tall' ||
      layer.id === 'layer-3d-buildings-detail'
    ) {
      continue;
    }
    if (
      layer.type === 'fill-extrusion' ||
      layer.id === 'building-top' ||
      layer.id.includes('building-3d') ||
      layer.id.includes('3d-building')
    ) {
      map.setLayoutProperty(layer.id, 'visibility', 'none');
    } else if (layer.id === 'building' && layer.type === 'fill') {
      map.setLayoutProperty(layer.id, 'visibility', visible ? 'none' : 'visible');
    }
  }

  if (!map.getSource('openfreemap-buildings')) {
    map.addSource('openfreemap-buildings', {
      type: 'vector',
      url: 'https://tiles.openfreemap.org/planet',
      attribution: '© OpenFreeMap, © OpenStreetMap',
    });
  }

  const vis = visible ? 'visible' : 'none';
  const beforeId = map.getLayer('observer-line-layer') ? 'observer-line-layer' : undefined;

  // LOD 1: Tall buildings & landmarks (>= 20m) visible from zoom 12.2 for skyline scale
  if (!map.getLayer('layer-3d-buildings-tall')) {
    map.addLayer(
      {
        id: 'layer-3d-buildings-tall',
        type: 'fill-extrusion',
        source: 'openfreemap-buildings',
        'source-layer': 'building',
        minzoom: 12.2,
        filter: [
          'all',
          ['!=', ['get', 'hide_3d'], true],
          ['>=', ['to-number', ['get', 'render_height'], 0], 20],
        ],
        layout: { visibility: vis },
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['to-number', ['get', 'render_height'], 20],
            20,
            '#2c405f',
            70,
            '#405c85',
            180,
            '#698ec0',
          ],
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.2,
            0,
            12.9,
            ['to-number', ['get', 'render_height'], 20],
          ],
          'fill-extrusion-base': [
            'interpolate',
            ['linear'],
            ['zoom'],
            12.2,
            0,
            12.9,
            ['to-number', ['get', 'render_min_height'], 0],
          ],
          'fill-extrusion-opacity': 1.0,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      beforeId
    );
  }

  // LOD 2: Low- and mid-rise urban fabric (< 20m) revealed smoothly at district zoom >= 13.4
  if (!map.getLayer('layer-3d-buildings-detail')) {
    map.addLayer(
      {
        id: 'layer-3d-buildings-detail',
        type: 'fill-extrusion',
        source: 'openfreemap-buildings',
        'source-layer': 'building',
        minzoom: 13.4,
        filter: [
          'all',
          ['!=', ['get', 'hide_3d'], true],
          ['<', ['to-number', ['get', 'render_height'], 10], 20],
        ],
        layout: { visibility: vis },
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['to-number', ['get', 'render_height'], 10],
            0,
            '#192438',
            10,
            '#22324c',
            20,
            '#2c405f',
          ],
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            13.4,
            0,
            14.0,
            ['to-number', ['get', 'render_height'], 10],
          ],
          'fill-extrusion-base': [
            'interpolate',
            ['linear'],
            ['zoom'],
            13.4,
            0,
            14.0,
            ['to-number', ['get', 'render_min_height'], 0],
          ],
          'fill-extrusion-opacity': 1.0,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      beforeId
    );
  }
}

export const BlastMap: React.FC<BlastMapProps> = ({
  params,
  effects,
  snapshot,
  layers,
  isPlaying,
  compareEffects,
  compareLabel,
  observerPoint,
  observerDistanceKm,
  interactionMode,
  basemap,
  cameraPresetTrigger,
  onChangeInteractionMode,
  onChangeBasemap,
  onEpicenterChange,
  onObserverChange,
  onEnableBuildings3d,
}) => {
  const { lang, t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const threeLayerRef = useRef<ExplosionThreeLayer | null>(null);
  const epicenterMarkerRef = useRef<maplibregl.Marker | null>(null);
  const observerMarkerRef = useRef<maplibregl.Marker | null>(null);
  const isMapReadyRef = useRef(false);

  // Keep latest callbacks/mode in refs for map click handlers
  const modeRef = useRef(interactionMode);
  modeRef.current = interactionMode;
  const onEpicenterRef = useRef(onEpicenterChange);
  onEpicenterRef.current = onEpicenterChange;
  const onObserverRef = useRef(onObserverChange);
  onObserverRef.current = onObserverChange;

  const [is3DView, setIs3DView] = useState(true);
  const [mapLoaded, setMapLoaded] = useState(false);

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialZoom = computeIdealZoom(
      params.epicenter.lat,
      Math.max(effects.lightBlastRadiusKm, effects.cloud.topKm * 0.9)
    );

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [params.epicenter.lng, params.epicenter.lat],
      zoom: initialZoom,
      pitch: 56,
      bearing: -18,
      maxPitch: 64,
      minZoom: 1.5,
      maxZoom: 17,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
      style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
      transformRequest: (url) => {
        if (CARTO_API_KEY && url.includes('cartocdn.com') && !url.includes('key=')) {
          const separator = url.includes('?') ? '&' : '?';
          return {
            url: `${url}${separator}key=${encodeURIComponent(CARTO_API_KEY)}`,
          };
        }
        return { url };
      },
    });

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      'bottom-right'
    );
    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      'bottom-right'
    );
    map.addControl(
      new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }),
      'bottom-left'
    );

    map.on('load', () => {
      // Deep atmospheric horizon sky for tilted 3D views
      map.setSky({
        'sky-color': '#050811',
        'horizon-color': '#18243b',
        'fog-color': '#0b101d',
        'sky-horizon-blend': 0.55,
        'horizon-fog-blend': 0.65,
        'fog-ground-blend': 0.8,
      });

      // 3D Terrain DEM + Hillshade (free AWS Terrain Tiles, no API key required)
      const terrainTiles = [
        'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      ];
      map.addSource('terrain-dem', {
        type: 'raster-dem',
        tiles: terrainTiles,
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
        attribution: '© AWS Terrain Tiles',
      });
      // Separate DEM source for hillshade avoids WebGL texture contention with 3D terrain
      map.addSource('hillshade-dem', {
        type: 'raster-dem',
        tiles: terrainTiles,
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
      });

      // Place satellite imagery & hillshade below vector labels for crisp readability
      const firstSymbolLayerId = map
        .getStyle()
        .layers?.find((l) => l.type === 'symbol')?.id;

      map.addSource('basemap-satellite', {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        attribution: '© Esri World Imagery',
      });
      map.addLayer(
        {
          id: 'layer-basemap-satellite',
          type: 'raster',
          source: 'basemap-satellite',
          layout: { visibility: 'none' },
        },
        firstSymbolLayerId
      );

      // Crisp shaded mountain relief (artifact-free even when 3D terrain mesh is OFF)
      map.addLayer(
        {
          id: 'layer-hillshade',
          type: 'hillshade',
          source: 'hillshade-dem',
          layout: { visibility: 'visible' },
          paint: {
            'hillshade-exaggeration': 0.36,
            'hillshade-shadow-color': '#020612',
            'hillshade-highlight-color': '#3f4f66',
            'hillshade-accent-color': '#0f172a',
          },
        },
        firstSymbolLayerId
      );

      if (layers.terrain3d) {
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1.35 });
      }

      // CARTO Voyager raster overlay (authenticated via transformRequest)
      map.addSource('basemap-topo', {
        type: 'raster',
        tiles: [
          'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
          'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
          'https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
        ],
        tileSize: 256,
        attribution: '© OpenStreetMap, © CARTO',
      });
      map.addLayer({
        id: 'layer-basemap-topo',
        type: 'raster',
        source: 'basemap-topo',
        layout: { visibility: 'none' },
      });

      // Fallout plume layers (under blast rings)
      map.addSource('fallout-zones', {
        type: 'geojson',
        data: buildFalloutGeoJSON(params, effects, layers, snapshot),
      });
      map.addLayer({
        id: 'fallout-fill',
        type: 'fill',
        source: 'fallout-zones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'fallout-outline',
        type: 'line',
        source: 'fallout-zones',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 1.3,
          'line-dasharray': [3, 2],
          'line-opacity': 0.85,
        },
      });

      // Primary geodesic blast zone layers
      map.addSource('blast-zones', {
        type: 'geojson',
        data: buildZoneGeoJSON(params.epicenter, effects, layers, snapshot),
      });
      map.addLayer({
        id: 'blast-zones-fill',
        type: 'fill',
        source: 'blast-zones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'blast-zones-outline',
        type: 'line',
        source: 'blast-zones',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'lineWidth'],
          'line-opacity': 0.9,
        },
      });

      // Comparison dashed rings
      map.addSource('compare-zones', {
        type: 'geojson',
        data: buildCompareGeoJSON(params.epicenter, compareEffects),
      });
      map.addLayer({
        id: 'compare-zones-line',
        type: 'line',
        source: 'compare-zones',
        paint: {
          'line-color': '#38bdf8',
          'line-width': ['get', 'lineWidth'],
          'line-dasharray': [4, 3],
          'line-opacity': 0.9,
        },
      });

      // 3D City Buildings — 2-tier Smart LOD (type-safe & HMR-resilient)
      ensureBuildingLodLayers(map, layers.buildings3d);

      // Observer measurement line
      map.addSource('observer-line', {
        type: 'geojson',
        data: buildObserverLineGeoJSON(params.epicenter, observerPoint),
      });
      map.addLayer({
        id: 'observer-line-layer',
        type: 'line',
        source: 'observer-line',
        paint: {
          'line-color': '#22d3ee',
          'line-width': 1.8,
          'line-dasharray': [2, 2],
          'line-opacity': 0.88,
        },
      });

      // 3D Three.js explosion, shockwave & mushroom cloud layer
      const threeLayer = new ExplosionThreeLayer({
        epicenter: params.epicenter,
        effects,
        snapshot,
        layers,
        compareEffects,
        isPlaying,
      });
      threeLayerRef.current = threeLayer;
      map.addLayer(threeLayer);

      // Draggable epicenter marker
      const epiEl = document.createElement('div');
      epiEl.className = 'epicenter-pin';
      epiEl.innerHTML = `
        <div style="position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:28px;cursor:grab;">
          <span style="position:absolute;width:26px;height:26px;border-radius:9999px;border:1.5px solid rgba(251,191,36,0.85);background:rgba(245,158,11,0.2);box-shadow:0 0 14px rgba(245,158,11,0.7);"></span>
          <span style="width:7px;height:7px;border-radius:9999px;background:#fef08a;box-shadow:0 0 8px #fef08a;"></span>
        </div>
      `;
      const epiMarker = new maplibregl.Marker({
        element: epiEl,
        draggable: true,
        anchor: 'center',
      })
        .setLngLat([params.epicenter.lng, params.epicenter.lat])
        .addTo(map);

      epiMarker.on('dragend', () => {
        const ll = epiMarker.getLngLat();
        onEpicenterRef.current({ lng: ll.lng, lat: ll.lat });
      });
      epicenterMarkerRef.current = epiMarker;

      // Map click handler
      map.on('click', (e) => {
        const coords: LngLat = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        if (modeRef.current === 'move-epicenter') {
          onEpicenterRef.current(coords);
        } else {
          onObserverRef.current(coords);
        }
      });

      map.on('pitch', () => {
        setIs3DView(map.getPitch() > 15);
      });

      isMapReadyRef.current = true;
      setMapLoaded(true);
    });

    mapRef.current = map;

    const resizeObs = new ResizeObserver(() => {
      map.resize();
    });
    resizeObs.observe(containerRef.current);

    return () => {
      resizeObs.disconnect();
      isMapReadyRef.current = false;
      epicenterMarkerRef.current?.remove();
      observerMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      threeLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update Basemap visibility without destroying custom layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapReadyRef.current) return;
    if (map.getLayer('layer-basemap-satellite')) {
      map.setLayoutProperty(
        'layer-basemap-satellite',
        'visibility',
        basemap === 'satellite' ? 'visible' : 'none'
      );
    }
    if (map.getLayer('layer-basemap-topo')) {
      map.setLayoutProperty(
        'layer-basemap-topo',
        'visibility',
        basemap === 'topo' ? 'visible' : 'none'
      );
    }
  }, [basemap, mapLoaded]);

  // Sync 3D Terrain independently (hillshade stays visible for artifact-free relief depth)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapReadyRef.current) return;

    if (map.getSource('terrain-dem')) {
      map.setTerrain(
        layers.terrain3d ? { source: 'terrain-dem', exaggeration: 1.35 } : null
      );
    }
    map.triggerRepaint();
  }, [layers.terrain3d, mapLoaded]);

  // Sync 3D City Buildings (2-tier Smart LOD, HMR-safe)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapReadyRef.current) return;

    ensureBuildingLodLayers(map, layers.buildings3d);
    const bldgVis = layers.buildings3d ? 'visible' : 'none';
    if (map.getLayer('layer-3d-buildings-tall')) {
      map.setLayoutProperty('layer-3d-buildings-tall', 'visibility', bldgVis);
    }
    if (map.getLayer('layer-3d-buildings-detail')) {
      map.setLayoutProperty('layer-3d-buildings-detail', 'visibility', bldgVis);
    }
    map.triggerRepaint();
  }, [layers.buildings3d, mapLoaded]);

  // Sync GeoJSON layers, Three.js 3D state, and Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapReadyRef.current) return;

    const blastSrc = map.getSource('blast-zones') as maplibregl.GeoJSONSource | undefined;
    blastSrc?.setData(buildZoneGeoJSON(params.epicenter, effects, layers, snapshot));

    const falloutSrc = map.getSource('fallout-zones') as maplibregl.GeoJSONSource | undefined;
    falloutSrc?.setData(buildFalloutGeoJSON(params, effects, layers, snapshot));

    const compareSrc = map.getSource('compare-zones') as maplibregl.GeoJSONSource | undefined;
    compareSrc?.setData(buildCompareGeoJSON(params.epicenter, compareEffects));

    const obsLineSrc = map.getSource('observer-line') as maplibregl.GeoJSONSource | undefined;
    obsLineSrc?.setData(buildObserverLineGeoJSON(params.epicenter, observerPoint));

    epicenterMarkerRef.current?.setLngLat([params.epicenter.lng, params.epicenter.lat]);

    // Sync Observer marker
    if (observerPoint) {
      const distBadge =
        observerDistanceKm !== null ? formatDistanceKm(observerDistanceKm, lang) : '';
      if (!observerMarkerRef.current) {
        const obsEl = document.createElement('div');
        obsEl.innerHTML = `
          <div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;">
            <div class="obs-label" style="background:rgba(8,14,26,0.9);border:1px solid rgba(34,211,238,0.65);color:#67e8f9;font-family:'JetBrains Mono',monospace;font-size:10px;padding:2px 6px;border-radius:6px;white-space:nowrap;margin-bottom:4px;box-shadow:0 4px 12px rgba(0,0,0,0.45);">${distBadge}</div>
            <div style="width:12px;height:12px;border-radius:9999px;background:#22d3ee;border:2px solid #08101c;box-shadow:0 0 12px rgba(34,211,238,0.9);"></div>
          </div>
        `;
        observerMarkerRef.current = new maplibregl.Marker({
          element: obsEl,
          anchor: 'bottom',
        })
          .setLngLat([observerPoint.lng, observerPoint.lat])
          .addTo(map);
      } else {
        observerMarkerRef.current.setLngLat([observerPoint.lng, observerPoint.lat]);
        const lbl = observerMarkerRef.current.getElement().querySelector('.obs-label');
        if (lbl) lbl.textContent = distBadge;
      }
    } else if (observerMarkerRef.current) {
      observerMarkerRef.current.remove();
      observerMarkerRef.current = null;
    }

    // Update 3D Three.js explosion layer
    threeLayerRef.current?.updateState({
      epicenter: params.epicenter,
      effects,
      snapshot,
      layers,
      compareEffects,
      isPlaying,
    });
  }, [params, effects, snapshot, layers, isPlaying, compareEffects, observerPoint, observerDistanceKm, mapLoaded, lang]);

  // Fly camera when preset or location changes explicitly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapReadyRef.current || cameraPresetTrigger === 0) return;

    const zoom = computeIdealZoom(
      params.epicenter.lat,
      Math.max(effects.lightBlastRadiusKm, effects.cloud.topKm * 0.9)
    );
    map.flyTo({
      center: [params.epicenter.lng, params.epicenter.lat],
      zoom,
      pitch: is3DView ? 56 : 0,
      bearing: is3DView ? -18 : 0,
      duration: 1100,
      essential: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraPresetTrigger]);

  const handleToggle3D = () => {
    const map = mapRef.current;
    if (!map) return;
    const next3D = !is3DView;
    setIs3DView(next3D);
    map.easeTo({
      pitch: next3D ? 56 : 0,
      bearing: next3D ? -18 : 0,
      duration: 750,
    });
  };

  const handleFocusEpicenter = () => {
    const map = mapRef.current;
    if (!map) return;
    const zoom = computeIdealZoom(
      params.epicenter.lat,
      Math.max(effects.lightBlastRadiusKm, effects.cloud.topKm * 0.9)
    );
    map.flyTo({
      center: [params.epicenter.lng, params.epicenter.lat],
      zoom,
      pitch: is3DView ? 56 : 0,
      bearing: is3DView ? -18 : 0,
      duration: 900,
    });
  };

  const handleLowHorizonView = () => {
    const map = mapRef.current;
    if (!map) return;
    setIs3DView(true);
    const zoom = computeIdealZoom(
      params.epicenter.lat,
      Math.max(effects.cloud.capRadiusKm * 1.4, effects.cloud.topKm * 1.15)
    );
    map.flyTo({
      center: [params.epicenter.lng, params.epicenter.lat],
      zoom: Math.min(zoom + 0.35, 14),
      pitch: 63,
      bearing: -10,
      duration: 1000,
    });
  };

  const handleCity3DView = () => {
    const map = mapRef.current;
    if (!map) return;
    onEnableBuildings3d();
    setIs3DView(true);
    map.flyTo({
      center: [params.epicenter.lng, params.epicenter.lat],
      zoom: 14.8,
      pitch: 58,
      bearing: -24,
      duration: 1100,
    });
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#06080f]">
      <div
        ref={containerRef}
        className={`w-full h-full ${
          interactionMode === 'move-epicenter' ? 'cursor-crosshair' : 'cursor-pointer'
        }`}
      />

      {/* Top-center floating interaction & camera toolbar (container-aware so sidebars never squish it) */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-[#0b101b]/92 border border-slate-700/50 backdrop-blur-sm shadow-2xl max-w-[calc(100%-20px)] overflow-x-auto whitespace-nowrap no-scrollbar">
        <button
          onClick={() => onChangeInteractionMode('inspect')}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
            interactionMode === 'inspect'
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
              : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
          }`}
          title={t(
            'Click the map to place an observer point and inspect effects',
            'Клик по карте ставит точку наблюдателя для расчёта последствий'
          )}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[480px]:inline">{t('Inspector', 'Инспектор')}</span>
        </button>

        <button
          onClick={() => onChangeInteractionMode('move-epicenter')}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
            interactionMode === 'move-epicenter'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
          }`}
          title={t(
            'Click the map to relocate ground zero',
            'Клик по карте переносит эпицентр взрыва'
          )}
        >
          <Crosshair className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[480px]:inline">{t('Ground Zero', 'Эпицентр')}</span>
        </button>

        <div className="w-px h-4 bg-slate-700/60 mx-0.5 shrink-0" />

        <button
          onClick={handleToggle3D}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
            is3DView
              ? 'bg-slate-700/70 text-slate-100'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
          }`}
          title={t('Toggle 3D perspective vs top-down 2D', 'Переключить 3D-перспективу и вид сверху')}
        >
          <Compass className="w-3.5 h-3.5 shrink-0" />
          <span>{is3DView ? '3D' : '2D'}</span>
        </button>

        <button
          onClick={handleLowHorizonView}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-slate-300 hover:text-amber-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t(
            'Low horizon angle — view mushroom cloud altitude',
            'Низкий угол камеры — оценить высоту грибовидного облака'
          )}
        >
          <Mountain className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[700px]:inline">{t('Altitude', 'Высота')}</span>
        </button>

        <button
          onClick={handleCity3DView}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-slate-300 hover:text-sky-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t(
            'Zoom down to 3D city blocks and buildings',
            'Приблизить камеру на уровень кварталов и зданий'
          )}
        >
          <Building2 className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[700px]:inline">{t('City 3D', 'Кварталы')}</span>
        </button>

        <button
          onClick={handleFocusEpicenter}
          className="p-1.5 rounded-lg shrink-0 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t('Recenter on ground zero', 'Центрировать на эпицентре')}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-slate-700/60 mx-0.5 shrink-0" />

        {/* Basemap switch */}
        <div className="flex items-center gap-0.5 bg-slate-900/70 rounded-lg p-0.5 shrink-0">
          {(
            [
              ['dark', t('Dark', 'Тёмная')],
              ['satellite', t('Satellite', 'Спутник')],
              ['topo', t('Map', 'Карта')],
            ] as Array<[BasemapStyle, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => onChangeBasemap(id)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                basemap === id
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Floating Legend Pill (sits cleanly above MapLibre ScaleControl, zero overlap with docked TimelineBar) */}
      <div className="pointer-events-none absolute bottom-10 left-2.5 z-10 hidden @[460px]:flex flex-col gap-1.5 px-3 py-2 rounded-xl bg-[#0b101b]/82 border border-slate-800/70 backdrop-blur-md text-[11px] max-w-[min(300px,calc(100%-80px))]">
        <div className="flex items-center gap-1.5 text-slate-400 font-medium uppercase tracking-wider text-[10px]">
          <Layers className="w-3 h-3 text-amber-400 shrink-0" />
          <span>{t('Map Layers', 'Слои карты')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#fef08a]" /> {t('Fireball', 'Шар')}
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#ef4444]" /> 20 psi
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#f97316]" /> 5 psi
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#f59e0b]" /> {t('Thermal', 'Тепло')}
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#38bdf8]" /> 1 psi
          </span>
          {effects.falloutZones.length > 0 && (
            <span className="flex items-center gap-1.5 text-purple-300">
              <span className="w-2 h-2 rounded-full bg-[#c084fc]" /> {t('Fallout', 'Осадки')}
            </span>
          )}
        </div>
        {compareLabel && (
          <div className="flex items-center gap-1.5 text-sky-300 pt-1 border-t border-slate-800/80 truncate">
            <span className="w-3 border-t-2 border-dashed border-sky-400 shrink-0" />
            <span className="truncate">
              {t('Compare:', 'Сравнение:')} {compareLabel}
            </span>
          </div>
        )}
        <div className="hidden @[680px]:flex items-center gap-1 text-[10px] text-slate-500 pt-0.5">
          <MapPin className="w-2.5 h-2.5 shrink-0" />
          <span>
            {t('Right-drag to orbit 3D camera', 'ПКМ + перетаскивание — вращение 3D-камеры')}
          </span>
        </div>
      </div>
    </div>
  );
};
