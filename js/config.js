// Map sources, layers and app constants
export const APP_NAME = 'Marion Map';
export const APP_VERSION = '1.0.3';

export const COUNTY = {
  name: 'Marion County, MS',
  center: [-89.83, 31.23],
  zoom: 10.2,
};

export const DATA = {
  meta: 'data/meta.json',
  pmtiles: 'data/parcels.pmtiles',
  attrs: 'data/parcels.json',
};

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services';
const MARIS = 'https://gis.mississippi.edu/server/rest/services';
const FEMA = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer';

// ArcGIS "export" endpoints rendered as 512 px tiles. MapLibre fills in {bbox-epsg-3857}.
const BBOX = 'bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&dpi=96';
const png = `${BBOX}&format=png32&transparent=true&f=image`;
const jpg = `${BBOX}&format=jpg&f=image`;

// Hosts the service worker caches tiles from
export const TILE_HOSTS = [
  'server.arcgisonline.com',
  'basemap.nationalmap.gov',
  'gis.mississippi.edu',
  'hazards.fema.gov',
];

export const SOURCES = {
  esri: {
    type: 'raster', tileSize: 256, maxzoom: 19,
    tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
  },
  maris_hr: {
    type: 'raster', tileSize: 512, minzoom: 12, maxzoom: 21,
    tiles: [`${MARIS}/Raster/Local_High_Res_2025/MapServer/export?${jpg}`],
    attribution: 'High-res imagery: MARIS / MDEM',
  },
  topo: {
    type: 'raster', tileSize: 256, maxzoom: 16,
    tiles: [`${USGS}/USGSTopo/MapServer/tile/{z}/{y}/{x}`],
    attribution: 'USGS The National Map',
  },
  roads: {
    type: 'raster', tileSize: 256, maxzoom: 19,
    tiles: [`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`],
    attribution: 'Labels © Esri',
  },
  places: {
    type: 'raster', tileSize: 256, maxzoom: 19,
    tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`],
  },
  hillshade: {
    type: 'raster', tileSize: 512, minzoom: 9, maxzoom: 18,
    tiles: [`${MARIS}/Elevation/MS_Statewide_LIDAR_Hillshade_2019/ImageServer/exportImage?${jpg}`],
    attribution: 'LiDAR: MARIS / MDEM',
  },
  contours: {
    type: 'raster', tileSize: 512, minzoom: 12, maxzoom: 18,
    tiles: [`${MARIS}/Vector/MS_sw_contours/MapServer/export?${png}`],
    attribution: 'Contours: USGS via MARIS',
  },
  plss: {
    type: 'raster', tileSize: 512, minzoom: 10, maxzoom: 18,
    tiles: [`${MARIS}/Cadastral/MS_PLSSFirstDivision_2018/MapServer/export?${png}`],
    attribution: 'PLSS: MARIS',
  },
  flood: {
    type: 'raster', tileSize: 512, minzoom: 10, maxzoom: 18,
    tiles: [`${FEMA}/export?${png}&layers=show:28`],
    attribution: 'Flood zones: FEMA NFHL',
  },
};

export const BASEMAPS = {
  sat: { name: 'Satellite', desc: 'Esri imagery', layers: ['bm-esri'] },
  hires: { name: 'MS 6-inch', desc: 'State high-res', layers: ['bm-esri', 'bm-maris'] },
  topo: { name: 'Topo', desc: 'USGS topo', layers: ['bm-topo'] },
};

export const OVERLAYS = [
  { id: 'parcels', name: 'Property lines', desc: 'Tax parcels, 2024 state release', on: true, layers: ['parcels-fill', 'parcels-casing', 'parcels-line'] },
  { id: 'owners', name: 'Owner names', desc: 'Show when zoomed in', on: true, layers: ['parcel-labels-big', 'parcel-labels'] },
  { id: 'roads', name: 'Roads & places', desc: 'Road names over imagery', on: true, layers: ['ov-roads', 'ov-places'] },
  { id: 'hillshade', name: 'LiDAR hillshade', desc: 'Terrain, ridges and drains', on: false, layers: ['ov-hillshade'], opacity: 0.5 },
  { id: 'contours', name: 'Contours', desc: 'USGS 1:24k, zoom in', on: false, layers: ['ov-contours'] },
  { id: 'plss', name: 'Section lines', desc: 'Public Land Survey sections', on: false, layers: ['ov-plss'] },
  { id: 'flood', name: 'Flood zones', desc: 'FEMA flood hazard areas', on: false, layers: ['ov-flood'], opacity: 0.55 },
  { id: 'forsale', name: 'Parcels for sale', desc: 'State tax-forfeited list, plus ones you mark', on: false, layers: ['sale-fill', 'sale-line', 'sale-labels'] },
  { id: 'listings', name: 'Market listings', desc: 'Imported from Redfin, kept on this phone', on: true, layers: ['listing-dot', 'listing-label'] },
  { id: 'mine', name: 'My waypoints & tracks', desc: 'Saved on this phone', on: true, layers: ['ud-fill', 'ud-line-casing', 'ud-line'] },
];

const PALETTE = ['#f4c430', '#ff8c42', '#ff5d8f', '#b388ff', '#4fc3f7', '#4dd0b1', '#c5e15c', '#e0a96d'];

export function buildStyle() {
  const glyphs = new URL('fonts/{fontstack}/{range}.pbf', document.baseURI).href
    .replace('%7Bfontstack%7D', '{fontstack}').replace('%7Brange%7D', '{range}');
  const empty = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  const raster = (id, source, extra = {}) => ({ id, type: 'raster', source, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 150, ...extra } });
  return {
    version: 8,
    glyphs,
    sources: { ...SOURCES, userdata: empty, measure: empty, track: empty, accuracy: empty, salepts: empty, listings: empty },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#1d2620' } },
      raster('bm-esri', 'esri'),
      raster('bm-maris', 'maris_hr'),
      raster('bm-topo', 'topo'),
      raster('ov-hillshade', 'hillshade', { 'raster-opacity': 0.5 }),
      raster('ov-flood', 'flood', { 'raster-opacity': 0.55 }),
      raster('ov-contours', 'contours'),
      raster('ov-plss', 'plss'),
      raster('ov-roads', 'roads'),
      raster('ov-places', 'places'),
      // Parcel layers are inserted here once the data loads (see parcelLayers)
      { id: 'ud-fill', type: 'fill', source: 'userdata', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.18 } },
      { id: 'ud-line-casing', type: 'line', source: 'userdata', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': 'rgba(0,0,0,0.55)', 'line-width': 6 } },
      { id: 'ud-line', type: 'line', source: 'userdata', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 } },
      { id: 'track-casing', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': 'rgba(0,0,0,0.6)', 'line-width': 7 } },
      { id: 'track-line', type: 'line', source: 'track', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ff3b30', 'line-width': 4 } },
      { id: 'measure-fill', type: 'fill', source: 'measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#00e5ff', 'fill-opacity': 0.15 } },
      { id: 'measure-casing', type: 'line', source: 'measure', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': 'rgba(0,0,0,0.6)', 'line-width': 6 } },
      { id: 'measure-line', type: 'line', source: 'measure', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#00e5ff', 'line-width': 3, 'line-dasharray': [2, 1] } },
      { id: 'measure-pts', type: 'circle', source: 'measure', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#00b8d4', 'circle-stroke-width': 3 } },
      { id: 'listing-dot', type: 'circle', source: 'listings', layout: { visibility: 'none' },
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 14, 7], 'circle-color': ['case', ['==', ['get', 'land'], 1], '#ff9f0a', '#bf5af2'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
      { id: 'listing-label', type: 'symbol', source: 'listings', minzoom: 10.5, layout: { visibility: 'none',
          'text-field': ['case', ['!=', ['get', 'a'], ''], ['concat', ['get', 'p'], '\n', ['get', 'a']], ['get', 'p']],
          'text-font': ['NotoSansMedium'], 'text-size': 11.5, 'text-offset': [0, -1.25], 'text-anchor': 'bottom', 'text-line-height': 1.1, 'text-padding': 2 },
        paint: { 'text-color': '#ffffff', 'text-halo-color': ['case', ['==', ['get', 'land'], 1], '#a35d00', '#6b2b8f'], 'text-halo-width': 2 } },
      { id: 'accuracy', type: 'fill', source: 'accuracy', paint: { 'fill-color': '#2f8cff', 'fill-opacity': 0.14, 'fill-outline-color': '#2f8cff' } },
    ],
  };
}

// Parcel layers, added under the user-data layers once the PMTiles archive is loaded
export function parcelLayers() {
  const gov = ['==', ['get', 'g'], 1];
  const fillColor = ['case', gov, '#2ecc71', ['match', ['get', 'c'], 0, PALETTE[0], 1, PALETTE[1], 2, PALETTE[2], 3, PALETTE[3], 4, PALETTE[4], 5, PALETTE[5], 6, PALETTE[6], PALETTE[7]]];
  const labelLayout = (minzoom) => ({
    'text-field': ['format', ['get', 'n'], {}, '\n', {}, ['concat', ['to-string', ['get', 'a']], ' ac'], { 'font-scale': 0.84 }],
    'text-font': ['NotoSansMedium'],
    'text-size': ['interpolate', ['linear'], ['zoom'], minzoom, 10.5, 17, 13.5],
    'text-max-width': 9,
    'text-line-height': 1.15,
    'text-padding': 3,
    'symbol-sort-key': ['-', 0, ['get', 'a']],
    visibility: 'visible',
  });
  const labelPaint = { 'text-color': ['case', gov, '#c9ffd9', '#ffffff'], 'text-halo-color': 'rgba(0,0,0,0.88)', 'text-halo-width': 1.5 };
  return [
    { id: 'parcels-fill', type: 'fill', source: 'parcels', 'source-layer': 'parcels', minzoom: 10,
      paint: { 'fill-color': fillColor, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, ['case', gov, 0.3, 0.04], 15, ['case', gov, 0.3, 0.15]] } },
    { id: 'parcels-casing', type: 'line', source: 'parcels', 'source-layer': 'parcels', minzoom: 12,
      paint: { 'line-color': 'rgba(0,0,0,0.5)', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 15, 3, 18, 5] } },
    { id: 'parcels-line', type: 'line', source: 'parcels', 'source-layer': 'parcels', minzoom: 10,
      paint: { 'line-color': ['case', gov, '#7dffa8', '#ffd84d'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.4, 13, 0.9, 15, 1.5, 18, 2.5], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.55, 12, 0.95] } },
    { id: 'parcel-sel-fill', type: 'fill', source: 'parcels', 'source-layer': 'parcels', filter: ['==', ['get', 'i'], -1], paint: { 'fill-color': '#00e5ff', 'fill-opacity': 0.16 } },
    { id: 'parcel-sel', type: 'line', source: 'parcels', 'source-layer': 'parcels', filter: ['==', ['get', 'i'], -1], paint: { 'line-color': '#00e5ff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 4.5] } },
    { id: 'sale-fill', type: 'fill', source: 'parcels', 'source-layer': 'parcels', filter: ['==', ['get', 'i'], -1], layout: { visibility: 'none' }, paint: { 'fill-color': '#ff2d55', 'fill-opacity': 0.28 } },
    { id: 'sale-line', type: 'line', source: 'parcels', 'source-layer': 'parcels', filter: ['==', ['get', 'i'], -1], layout: { visibility: 'none' }, paint: { 'line-color': '#ff2d55', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 16, 4] } },
    { id: 'parcel-labels-big', type: 'symbol', source: 'parcels', 'source-layer': 'labels', minzoom: 13.2, maxzoom: 15.2, filter: ['>=', ['get', 'a'], 15], layout: labelLayout(13.2), paint: labelPaint },
    { id: 'parcel-labels', type: 'symbol', source: 'parcels', 'source-layer': 'labels', minzoom: 15.2, layout: labelLayout(15.2), paint: labelPaint },
    { id: 'sale-labels', type: 'symbol', source: 'salepts', minzoom: 11,
      layout: { visibility: 'none', 'text-field': ['get', 't'], 'text-font': ['NotoSansMedium'], 'text-size': 11.5, 'text-offset': [0, -1.6], 'text-allow-overlap': true, 'text-line-height': 1.1 },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#c2002f', 'text-halo-width': 2.2 } },
  ];
}

export const WAYPOINT_TYPES = [
  { id: 'pin', icon: '📍', name: 'Pin' },
  { id: 'stand', icon: '🪜', name: 'Stand' },
  { id: 'blind', icon: '⛺', name: 'Blind' },
  { id: 'feeder', icon: '🌽', name: 'Feeder' },
  { id: 'camera', icon: '📷', name: 'Camera' },
  { id: 'plot', icon: '🌱', name: 'Food plot' },
  { id: 'deer', icon: '🦌', name: 'Deer' },
  { id: 'turkey', icon: '🦃', name: 'Turkey' },
  { id: 'hog', icon: '🐗', name: 'Hog' },
  { id: 'blood', icon: '🩸', name: 'Blood trail' },
  { id: 'water', icon: '💧', name: 'Water' },
  { id: 'truck', icon: '🛻', name: 'Parking' },
  { id: 'gate', icon: '🚧', name: 'Gate' },
  { id: 'camp', icon: '🏠', name: 'Camp' },
  { id: 'corner', icon: '📐', name: 'Corner' },
  { id: 'flag', icon: '🚩', name: 'Flag' },
  { id: 'hazard', icon: '⚠️', name: 'Hazard' },
];

export const COLORS = ['#ff9f0a', '#ff3b30', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ffffff', '#8e8e93'];

export const LINKS = {
  landRoll: 'http://www.deltacomputersystems.com/MS/MS46/PLINKQUERYM.HTML',
  appraisal: 'http://www.deltacomputersystems.com/ms/ms46/PAPPRAISALM.HTML',
  taxMaps: 'http://www.mariongis.com/',
};
