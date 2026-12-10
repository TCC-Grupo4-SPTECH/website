import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import * as L from 'leaflet';
import { Chart, ChartConfiguration } from 'chart.js';
import { DeforestationAnalysis, DeforestationAnalysisService } from '../../../core/services/deforestation-analysis.service';
import type { AnalysisCamera, AnalysisKpi } from '../../../core/services/analysis.types';
import { MacawFeature, MacawGeoJsonService } from '../../../core/services/macaw-geojson.service';
import { SightingFeature, SightingFeatureCollection, SightingGeoJsonService } from '../../../core/services/sighting-geojson.service';
import {
  COLORS,
  LEGEND_LABELS,
  TICKS,
  createBaseMap,
  downloadCsv,
  numberFormat,
} from '../../../core/shared/analysis-theme';

/** Cor do polígono pelo ano da última detecção: mais antigo = marrom escuro, mais recente = laranja vivo. */
function colorForYear(year: number, firstYear: number, lastYear: number): string {
  const ratio = lastYear === firstYear ? 1 : Math.max(0, Math.min(1, (year - firstYear) / (lastYear - firstYear)));
  const from = [122, 74, 53];
  const to = [255, 140, 80];
  const [r, g, b] = from.map((channel, index) => Math.round(channel + ((to[index] ?? channel) - channel) * ratio));
  return `rgb(${r}, ${g}, ${b})`;
}

@Component({
  selector: 'app-deforestation-analysis',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './deforestation-analysis.html',
  styleUrls: ['../analysis-shared.scss', './deforestation-analysis.scss'],
})
export class DeforestationAnalysisPage implements AfterViewInit, OnDestroy {
  @ViewChild('mapElement') private readonly mapElement?: ElementRef<HTMLDivElement>;
  @ViewChild('yearlyCanvas') private readonly yearlyCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('distanceCanvas') private readonly distanceCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('scatterCanvas') private readonly scatterCanvas?: ElementRef<HTMLCanvasElement>;

  protected readonly radii = [1, 5, 10];
  /** Filtro do mapa pelo ano da última detecção (`ano_final`) de cada polígono. */
  protected readonly sinceYears = [
    { value: 0, label: 'Todos' },
    { value: 2016, label: '2016' },
    { value: 2020, label: '2020' },
    { value: 2023, label: '2023' },
    { value: 2025, label: '2025' },
  ];
  protected readonly radiusKm = signal(5);
  protected readonly sinceYear = signal(0);
  protected readonly data = signal<DeforestationAnalysis | null>(null);
  protected readonly selectedCamera = signal<AnalysisCamera | null>(null);
  protected readonly selectedBand = signal<string | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly loadFailed = signal(false);
  protected readonly isLoadingPolygons = signal(true);
  protected readonly polygonsFailed = signal(false);
  protected readonly visiblePolygons = signal(0);
  protected readonly placeholders = [1, 2, 3, 4, 5, 6];

  private readonly analysisService = inject(DeforestationAnalysisService);
  private readonly macawGeoJsonService = inject(MacawGeoJsonService);
  private readonly geoJsonService = inject(SightingGeoJsonService);
  private charts: Chart[] = [];
  private map?: L.Map;
  private renderer?: L.Renderer;
  private polygonLayer?: L.GeoJSON;
  private cameraLayer?: L.LayerGroup;
  private macawLayer?: L.LayerGroup;
  private readonly cameraMarkers = new Map<string, L.CircleMarker>();
  private readonly macawMarkers = new Map<string, L.CircleMarker>();
  private collection?: SightingFeatureCollection;
  private yearRange = { min: 2001, max: 2025 };
  private hasFittedMap = false;
  private requestId = 0;
  private drawToken = 0;
  private destroyed = false;

  ngAfterViewInit(): void {
    const container = this.mapElement?.nativeElement;
    if (container) {
      this.map = createBaseMap(container);
      this.renderer = L.canvas({ padding: 0.2 });
      this.cameraLayer = L.layerGroup().addTo(this.map);
      this.macawLayer = L.layerGroup().addTo(this.map);
    }
    void this.load();
    void this.loadPolygons();
    void this.loadMacaws();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.drawToken++;
    this.charts.forEach((chart) => chart.destroy());
    this.map?.remove();
  }

  protected onRadiusChange(event: Event): void {
    this.radiusKm.set(Number((event.target as HTMLSelectElement).value));
    void this.load();
  }

  /** O filtro de ano só afeta o mapa: redesenha os polígonos sem chamar a API. */
  protected onSinceYearChange(event: Event): void {
    this.sinceYear.set(Number((event.target as HTMLSelectElement).value));
    void this.drawPolygons();
  }

  protected exportCsv(): void {
    const data = this.data();
    if (!data) return;
    downloadCsv(
      `desmatamento-por-camera-${this.radiusKm()}km.csv`,
      ['Câmera', ...data.table.columns, 'Situação'],
      data.table.rows.map((row) => [row.camera, ...row.cells, row.statusLabel]),
    );
  }

  protected formatNumber(value: number): string {
    return new Intl.NumberFormat('pt-BR').format(value);
  }

  protected hasHabitatSeries(data: DeforestationAnalysis): boolean {
    return data.yearly.some((item) => item.outsideHabitatPct !== null);
  }

  protected visibleKpis(data: DeforestationAnalysis): AnalysisKpi[] {
    const camera = this.selectedCamera();
    if (camera) {
      return [
        { label: 'DESMATAMENTO NO ENTORNO', value: `${numberFormat.format(camera.percent ?? 0)}%`, hint: `área desmatada no raio de ${data.radiusKm} km`, tone: camera.percent !== undefined && camera.percent >= 15 ? 'alert' : 'neutral' },
        { label: 'AVISTAMENTOS NO LOCAL', value: numberFormat.format(camera.sightings ?? 0), hint: 'registros associados a este local', tone: 'neutral' },
        { label: 'DISTÂNCIA MAIS PRÓXIMA', value: `${numberFormat.format(camera.distanceKm ?? 0)} km`, hint: camera.distanceBand ?? 'faixa de proximidade', tone: 'neutral' },
        ...(camera.outsideHabitatPct === null || camera.outsideHabitatPct === undefined
          ? []
          : [{ label: 'FORA DO HABITAT', value: `${numberFormat.format(camera.outsideHabitatPct)}%`, hint: 'registros deste local fora do habitat', tone: 'alert' as const }]),
      ];
    }

    const band = this.selectedBand();
    if (band) {
      const cameras = data.cameras.filter((item) => item.distanceBand === band);
      const sightings = cameras.reduce((total, item) => total + (item.sightings ?? 0), 0);
      const averagePercent = cameras.length ? cameras.reduce((total, item) => total + (item.percent ?? 0), 0) / cameras.length : 0;
      return [
        { label: 'FAIXA SELECIONADA', value: band, hint: `${cameras.length} locais nesta faixa`, tone: 'neutral' },
        { label: 'AVISTAMENTOS NA FAIXA', value: numberFormat.format(sightings), hint: 'registros dos locais enquadrados', tone: 'neutral' },
        { label: 'DESMATAMENTO MÉDIO', value: `${numberFormat.format(averagePercent)}%`, hint: `média no raio de ${data.radiusKm} km`, tone: averagePercent >= 15 ? 'alert' : 'neutral' },
      ];
    }

    return data.kpis;
  }

  protected selectCamera(cameraId: string): void {
    const data = this.data();
    const camera = data?.cameras.find((item) => item.id === cameraId);
    if (!data || !camera) return;
    this.selectedCamera.set(camera);
    this.selectedBand.set(null);
    this.renderCameras(data);
    this.focusCamera(camera.id, data);
  }

  protected clearSelection(): void {
    this.selectedCamera.set(null);
    this.selectedBand.set(null);
    const data = this.data();
    if (data) {
      this.hasFittedMap = false;
      this.renderCameras(data);
    }
  }

  protected async load(): Promise<void> {
    const request = ++this.requestId;
    this.isLoading.set(true);
    this.loadFailed.set(false);

    try {
      const data = await this.analysisService.getAnalysis(this.radiusKm());
      if (this.destroyed || request !== this.requestId) return;
      this.data.set(data);
      this.selectedCamera.set(null);
      this.selectedBand.set(null);
      if (this.hasHabitatSeries(data)) {
        // O canvas é criado pelo @if depois da atualização do sinal.
        setTimeout(() => {
          if (!this.destroyed && request === this.requestId) this.renderYearly(data);
        });
      }
      this.renderDistance(data);
      this.renderScatter(data);
      this.renderCameras(data);
    } catch {
      if (!this.destroyed && request === this.requestId) this.loadFailed.set(true);
    } finally {
      if (!this.destroyed && request === this.requestId) this.isLoading.set(false);
    }
  }

  /** Baixa o GeoJSON do S3 (mesmo caminho da dashboard principal: URL assinada + Web Worker). */
  protected async loadPolygons(): Promise<void> {
    this.isLoadingPolygons.set(true);
    this.polygonsFailed.set(false);

    try {
      const collection = await this.geoJsonService.getSightingsGeoJson();
      if (this.destroyed) return;
      this.collection = collection;
      const years = collection.features.flatMap((feature) => feature.properties.ano_final ?? []);
      if (years.length) this.yearRange = { min: years.reduce((a, b) => Math.min(a, b)), max: years.reduce((a, b) => Math.max(a, b)) };
      await this.drawPolygons();
    } catch {
      if (!this.destroyed) this.polygonsFailed.set(true);
    } finally {
      if (!this.destroyed) this.isLoadingPolygons.set(false);
    }
  }

  /** Desenha em lotes para não travar a tela com ~11 mil polígonos. */
  private async drawPolygons(): Promise<void> {
    if (!this.map || !this.collection) return;
    const token = ++this.drawToken;

    this.polygonLayer?.remove();
    const layer = L.geoJSON(undefined, {
      interactive: false,
      style: (feature) => this.polygonStyle(feature as SightingFeature),
    }).addTo(this.map);
    layer.bringToBack();
    this.polygonLayer = layer;

    const features = this.collection.features.filter((feature) => (feature.properties.ano_final ?? 0) >= this.sinceYear());
    this.visiblePolygons.set(features.length);

    const batchSize = 500;
    for (let index = 0; index < features.length; index += batchSize) {
      if (this.destroyed || token !== this.drawToken) return;
      layer.addData({ type: 'FeatureCollection', features: features.slice(index, index + batchSize) } as SightingFeatureCollection);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }

  private polygonStyle(feature: SightingFeature): L.PathOptions {
    const color = colorForYear(feature.properties.ano_final ?? this.yearRange.min, this.yearRange.min, this.yearRange.max);
    return { color, weight: 0.6, fillColor: color, fillOpacity: 0.55, renderer: this.renderer };
  }

  private replaceChart(canvas: ElementRef<HTMLCanvasElement> | undefined, config: ChartConfiguration): void {
    if (!canvas) return;
    const previous = Chart.getChart(canvas.nativeElement);
    previous?.destroy();
    this.charts = this.charts.filter((chart) => chart !== previous);
    this.charts.push(new Chart(canvas.nativeElement, config));
  }

  private renderYearly(data: DeforestationAnalysis): void {
    this.replaceChart(this.yearlyCanvas, {
      type: 'bar',
      data: {
        labels: data.yearly.map((item) => String(item.year)),
        datasets: [
          {
            type: 'bar',
            label: 'Avistamentos no ano',
            data: data.yearly.map((item) => item.sightings),
            backgroundColor: 'rgba(216, 157, 40, 0.6)',
            borderColor: COLORS.amber,
            borderWidth: 1,
            yAxisID: 'y',
            order: 2,
          },
          {
            type: 'line',
            label: '% fora do habitat',
            data: data.yearly.map((item) => item.outsideHabitatPct),
            borderColor: COLORS.deforest,
            backgroundColor: COLORS.deforest,
            borderWidth: 3,
            pointRadius: 4,
            tension: 0.3,
            spanGaps: true,
            yAxisID: 'y1',
            order: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: LEGEND_LABELS } },
        scales: {
          x: { ticks: TICKS, grid: { color: COLORS.grid } },
          y: {
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Avistamentos', color: COLORS.muted },
            ticks: { ...TICKS, precision: 0 },
            grid: { color: COLORS.gridStrong },
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            title: { display: true, text: '% fora do habitat', color: COLORS.muted },
            ticks: { ...TICKS, callback: (value) => `${value}%` },
            grid: { drawOnChartArea: false },
          },
        },
      },
    });
  }

  private renderDistance(data: DeforestationAnalysis): void {
    this.replaceChart(this.distanceCanvas, {
      type: 'bar',
      data: {
        labels: data.byDistance.map((item) => item.band),
        datasets: [
          {
            label: '% dos avistamentos',
            data: data.byDistance.map((item) => item.share),
            backgroundColor: ['#8a3f2b', '#cf6043', '#d9803a', '#d89d28', '#a6ad96', '#78a7a0'],
            borderWidth: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_event, elements) => {
          const element = elements[0];
          const band = element ? data.byDistance[element.index]?.band : undefined;
          if (band) this.selectDistanceBand(band, data);
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (context) => `${numberFormat.format(Number(context.parsed.y))}% dos avistamentos`,
              afterLabel: (context) => `${numberFormat.format(data.byDistance[context.dataIndex]?.count ?? 0)} registros`,
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: 'Distância à borda do desmatamento', color: COLORS.muted },
            ticks: TICKS,
            grid: { display: false },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: '% dos avistamentos', color: COLORS.muted },
            ticks: { ...TICKS, callback: (value) => `${value}%` },
            grid: { color: COLORS.gridStrong },
          },
        },
      },
    });
  }

  private renderScatter(data: DeforestationAnalysis): void {
    const xs = data.scatter.map((point) => point.x);
    const ys = data.scatter.map((point) => point.y);
    const minX = xs.length ? xs.reduce((a, b) => Math.min(a, b)) : 0;
    const maxX = xs.length ? xs.reduce((a, b) => Math.max(a, b)) : 0;
    // Com um registro por câmera, todos os pontos têm y = 1. Mantemos 0–2
    // para que esse valor fique no centro, em vez de colado no topo do gráfico.
    const maxY = ys.length ? ys.reduce((a, b) => Math.max(a, b)) : 0;
    const yAxisMax = Math.max(2, Math.ceil(maxY * 1.2));
    const regression = data.regression;

    this.replaceChart(this.scatterCanvas, {
      type: 'scatter',
      data: {
        datasets: [
          {
            type: 'scatter',
            label: 'Câmeras',
            data: data.scatter.map((point) => ({ x: point.x, y: point.y })),
            backgroundColor: COLORS.macaw,
            borderColor: '#c8ebff',
            borderWidth: 1.5,
            pointRadius: 6,
            pointHoverRadius: 8,
          },
          {
            type: 'line',
            label: 'Tendência',
            data: regression
              ? [
                  { x: minX, y: regression.intercept + regression.slope * minX },
                  { x: maxX, y: regression.intercept + regression.slope * maxX },
                ]
              : [],
            borderColor: COLORS.amber,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onClick: (_event, elements) => {
          const element = elements.find((item) => item.datasetIndex === 0);
          const point = element ? data.scatter[element.index] : undefined;
          if (point) this.selectCamera(point.camera);
        },
        plugins: {
          legend: { labels: LEGEND_LABELS },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: {
              label: (context) => {
                const point = data.scatter[context.dataIndex];
                return point ? `${point.camera}: ${numberFormat.format(point.x)}% desmatado · ${numberFormat.format(point.y)} avistamentos` : '';
              },
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `% da área desmatada em ${data.radiusKm} km`, color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.grid },
          },
          y: {
            min: 0,
            max: yAxisMax,
            title: { display: true, text: 'Avistamentos registrados', color: COLORS.muted },
            ticks: { ...TICKS, precision: 0, stepSize: 1 },
            grid: { color: COLORS.gridStrong },
          },
        },
      },
    });
  }

  private renderCameras(data: DeforestationAnalysis): void {
    if (!this.map || !this.cameraLayer) return;
    this.cameraLayer.clearLayers();
    this.cameraMarkers.clear();
    const cameras = this.selectedBand()
      ? data.cameras.filter((camera) => camera.distanceBand === this.selectedBand())
      : data.cameras;

    for (const camera of cameras) {
      L.circle([camera.lat, camera.lon], {
        pane: 'markerPane',
        radius: data.radiusKm * 1000,
        color: '#c8ebff',
        weight: 1.2,
        dashArray: '5 5',
        fillOpacity: 0.04,
        interactive: false,
      }).addTo(this.cameraLayer);
      const marker = L.circleMarker([camera.lat, camera.lon], {
        pane: 'markerPane',
        radius: 6,
        color: '#c8ebff',
        weight: 2,
        fillColor: COLORS.macaw,
        fillOpacity: 0.95,
      }).bindTooltip(camera.id).bindPopup(`<strong>Local monitorado</strong><br>${this.escapeHtml(camera.id)}`).addTo(this.cameraLayer);
      this.cameraMarkers.set(camera.id, marker);
    }

    this.updateMacawVisibility(cameras);

    if (!this.hasFittedMap && cameras.length) {
      this.hasFittedMap = true;
      this.map.fitBounds(L.latLngBounds(cameras.map((camera) => [camera.lat, camera.lon] as [number, number])), {
        padding: [40, 40],
        maxZoom: 9,
      });
    }
  }

  private selectDistanceBand(band: string, data: DeforestationAnalysis): void {
    const cameras = data.cameras.filter((item) => item.distanceBand === band);
    if (!cameras.length || !this.map) return;
    this.selectedCamera.set(null);
    this.selectedBand.set(band);
    this.renderCameras(data);
    this.map.fitBounds(L.latLngBounds(cameras.map((camera) => [camera.lat, camera.lon] as [number, number])), {
      padding: [50, 50],
      maxZoom: 9,
    });
  }

  private updateMacawVisibility(cameras: AnalysisCamera[]): void {
    for (const marker of this.macawMarkers.values()) {
      const visible = cameras.some((camera) =>
        marker.getLatLng().distanceTo([camera.lat, camera.lon]) <= 2500,
      );
      marker.setStyle({ opacity: visible ? 1 : 0, fillOpacity: visible ? 0.95 : 0 });
      if (!visible) marker.closePopup();
    }
  }

  private async loadMacaws(): Promise<void> {
    try {
      const collection = await this.macawGeoJsonService.getMacaws();
      if (this.destroyed || !this.macawLayer) return;

      for (const feature of collection.features) {
        const [longitude, latitude] = feature.geometry.coordinates;
        const marker = L.circleMarker([latitude, longitude], {
          radius: 5,
          color: '#c8ebff',
          weight: 2,
          fillColor: '#1976d2',
          fillOpacity: 0.95,
        }).bindPopup(this.macawPopup(feature), {
          closeButton: false,
          offset: [0, -4],
          className: 'macaw-popup-container',
        });

        marker.on('mouseover', () => marker.openPopup());
        marker.on('mouseout', () => marker.closePopup());
        marker.addTo(this.macawLayer);
        this.macawMarkers.set(feature.properties.id, marker);
      }
    } catch {
      // O mapa de análise continua utilizável sem a camada de fotos.
    }
  }

  private focusCamera(cameraId: string, data: DeforestationAnalysis): void {
    const camera = data.cameras.find((item) => item.id === cameraId);
    if (!camera || !this.map) return;

    const location = L.latLng(camera.lat, camera.lon);
    this.map.flyTo(location, Math.max(this.map.getZoom(), 10), { duration: 0.8 });

    const closestMacaw = [...this.macawMarkers.entries()]
      .map(([id, marker]) => ({ id, marker, distance: marker.getLatLng().distanceTo(location) }))
      .sort((a, b) => a.distance - b.distance)[0];

    if (closestMacaw && closestMacaw.distance <= 2500) {
      closestMacaw.marker.openPopup();
      return;
    }

    this.cameraMarkers.get(cameraId)?.openPopup();
  }

  private macawPopup(feature: MacawFeature): string {
    const properties = feature.properties;
    const confidence = `${Math.round(Number(properties.yolo_confidence_avg) * 100)}%`;
    const detectedAt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(properties.timestamp));
    return `<article class="macaw-popup"><img src="${this.escapeHtml(properties.urlimg)}" alt="Registro de arara-azul"><div><strong>Arara-azul</strong><span>${this.escapeHtml(properties.qtd_individuos)} indivíduos</span><span>Confiança: ${confidence}</span><span>${detectedAt}</span></div></article>`;
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ?? character);
  }
}
