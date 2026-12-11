import { Component, OnDestroy, inject, signal } from '@angular/core';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import * as L from 'leaflet';
import { FireAnalysisService } from '../services/fire-analysis.service';

type FireGrid = FeatureCollection<Polygon | MultiPolygon, { celula: number }>;

const lowColor = [255, 241, 166];
const highColor = [186, 24, 41];
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 3 });

@Component({
  selector: 'app-fire-index-layer',
  templateUrl: './fire-index-layer.html',
  styleUrl: './fire-index-layer.scss',
})
export class FireIndexLayer implements OnDestroy {
  protected readonly dateLabel = signal<string | null>(null);
  private readonly layerVisible = signal(true);
  readonly visible = this.layerVisible.asReadonly();
  protected readonly status = signal<'loading' | 'error' | 'empty' | 'ready'>('loading');
  protected readonly range = signal<{ min: string; max: string } | null>(null);
  readonly gradient = `linear-gradient(90deg in srgb, rgb(${lowColor.join(', ')}), rgb(${highColor.join(', ')}))`;
  protected readonly missingColor = '#7a8480';

  private readonly service = inject(FireAnalysisService);
  private map?: L.Map;
  private grid?: FireGrid;
  private layer?: L.GeoJSON;
  private readonly cells = new Map<string, L.Polygon>();
  private pendingCell?: string;
  private focusedCell?: L.Polygon;
  private request?: AbortController;
  hasFittedMap = false;

  initialize(map: L.Map): void {
    this.map = map;
    map.createPane('fire-grid').style.zIndex = '390';
    void this.load();
  }

  ngOnDestroy(): void {
    this.request?.abort();
  }

  setVisible(visible: boolean): void {
    this.layerVisible.set(visible);
    if (visible) {
      this.showLayer();
    } else {
      this.pendingCell = undefined;
      this.layer?.remove();
    }
  }

  focusCell(cellId: string): void {
    this.pendingCell = cellId;
    this.setVisible(true);
  }

  protected async load(): Promise<void> {
    if (!this.map) return;
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    this.status.set('loading');
    this.dateLabel.set(null);
    this.range.set(null);
    this.layer?.remove();
    this.layer = undefined;
    this.cells.clear();
    this.focusedCell = undefined;

    const [grid, index] = await Promise.allSettled([
      this.grid ?? this.fetchGrid(request.signal),
      this.service.getDailyFireIndex(request.signal),
    ]);
    if (request.signal.aborted) return;
    if (grid.status === 'rejected') {
      this.status.set('error');
      return;
    }
    this.grid = grid.value;

    const dailyIndex = index.status === 'fulfilled' ? index.value : null;
    if (dailyIndex) this.dateLabel.set(dailyIndex.date.split('-').reverse().join('/'));
    const values = dailyIndex?.values ?? new Map<number, number>();
    const visibleValues = grid.value.features
      .map(({ properties }) => values.get(properties.celula))
      .filter((value) => value !== undefined);
    const min = Math.min(...visibleValues);
    const max = Math.max(...visibleValues);
    if (visibleValues.length) this.range.set({ min: percent.format(min), max: percent.format(max) });

    this.layer = L.geoJSON(grid.value, {
      pane: 'fire-grid',
      style: (feature) => {
        const value = values.get(feature?.properties.celula);
        if (value === undefined) {
          return { color: '#292a23', weight: 1, fillColor: this.missingColor, fillOpacity: 0.48 };
        }
        const position = min === max ? 0 : (value - min) / (max - min);
        const channels = lowColor.map((channel, i) => Math.round(channel + (highColor[i] - channel) * position));
        return { color: '#292a23', weight: 1, fillColor: `rgb(${channels.join(', ')})`, fillOpacity: 0.78 };
      },
      onEachFeature: (feature, layer) => {
        const cell = feature.properties.celula;
        if (layer instanceof L.Polygon) this.cells.set(String(cell), layer);
        const value = values.get(cell);
        const label = value === undefined ? 'Sem previsão' : percent.format(value);
        layer.bindTooltip(`Célula ${cell} · ${label}`, { sticky: true });
      },
    });

    if (this.visible()) this.showLayer();
    this.status.set(index.status === 'rejected' ? 'error' : visibleValues.length ? 'ready' : 'empty');
  }

  private showLayer(): void {
    if (!this.map || !this.layer) return;
    this.layer.addTo(this.map);
    const cell = this.pendingCell === undefined ? undefined : this.cells.get(this.pendingCell);
    this.pendingCell = undefined;
    if (cell) {
      const bounds = cell.getBounds();
      this.focusedCell?.closeTooltip();
      this.focusedCell = cell;
      this.map.fitBounds(bounds, { padding: [32, 32], maxZoom: 10, animate: false });
      cell.openTooltip(bounds.getCenter());
      this.map.getContainer().scrollIntoView({ block: 'nearest' });
    } else if (!this.hasFittedMap) {
      this.map.fitBounds(this.layer.getBounds(), { padding: [20, 20], animate: false });
    }
    this.hasFittedMap = true;
  }

  private async fetchGrid(signal: AbortSignal): Promise<FireGrid> {
    const response = await fetch('grade_pantanal.geojson', { signal });
    if (!response.ok) throw new Error(`Could not load Pantanal grid (${response.status})`);
    return response.json() as Promise<FireGrid>;
  }
}
