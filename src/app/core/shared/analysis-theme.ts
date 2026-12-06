import { Chart, registerables } from 'chart.js';
import * as L from 'leaflet';

Chart.register(...registerables);

/** Paleta das telas de análise (mesma da dashboard principal). */
export const COLORS = {
  amber: '#d89d28',
  teal: '#78a7a0',
  sage: '#a6ad96',
  fire: '#e0643a',
  deforest: '#cf6043',
  macaw: '#1976d2',
  text: '#c8cdbd',
  muted: '#a6ad96',
  grid: '#203228',
  gridStrong: '#2e3d31',
} as const;

export const MONTH_LABELS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
export const TICKS = { color: COLORS.muted };
export const LEGEND_LABELS = { color: COLORS.text, boxWidth: 14, boxHeight: 3, padding: 16 };
export const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Mapa base igual ao da dashboard: imagem de satélite Esri + divisas dos estados. */
export function createBaseMap(container: HTMLElement): L.Map {
  const map = L.map(container, { zoomControl: false, attributionControl: true }).setView([-19.2, -57], 7);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 18,
    attribution: 'Tiles &copy; Esri',
  }).addTo(map);

  fetch('brazil-states.geojson')
    .then((response) => (response.ok ? response.json() : Promise.reject()))
    .then((boundaries: GeoJSON.GeoJsonObject) => {
      L.geoJSON(boundaries, {
        interactive: false,
        style: { color: '#fff4cb', weight: 1.5, opacity: 0.95, fill: false },
      }).addTo(map);
    })
    .catch(() => undefined);

  return map;
}

/** Baixa uma tabela como CSV (com BOM para o Excel abrir os acentos corretamente). */
export function downloadCsv(filename: string, header: string[], rows: string[][]): void {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const content = [header, ...rows].map((line) => line.map(escape).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff' + content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
