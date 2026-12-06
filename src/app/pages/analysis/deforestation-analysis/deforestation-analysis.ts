import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import * as L from 'leaflet';
import { Chart, ChartConfiguration } from 'chart.js';
import { AnalysisMockService, DeforestationAnalysis } from '../../../core/services/analysis-mock.service';
import {
  COLORS,
  LEGEND_LABELS,
  TICKS,
  createBaseMap,
  downloadCsv,
  numberFormat,
} from '../../../core/shared/analysis-theme';

/** Cor do polígono pelo ano: mais antigo = marrom escuro, mais recente = laranja vivo. */
function colorForYear(year: number, firstYear: number, lastYear: number): string {
  const ratio = lastYear === firstYear ? 1 : (year - firstYear) / (lastYear - firstYear);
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
  protected readonly sinceYears = [2019, 2022, 2024, 2026];
  protected readonly radiusKm = signal(5);
  protected readonly sinceYear = signal(2019);
  protected readonly data = signal<DeforestationAnalysis | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly loadFailed = signal(false);
  protected readonly visiblePolygons = signal(0);
  protected readonly placeholders = [1, 2, 3, 4, 5, 6];

  private readonly service = inject(AnalysisMockService);
  private charts: Chart[] = [];
  private map?: L.Map;
  private overlay?: L.LayerGroup;
  private hasFittedMap = false;
  private requestId = 0;
  private destroyed = false;

  ngAfterViewInit(): void {
    const container = this.mapElement?.nativeElement;
    if (container) {
      this.map = createBaseMap(container);
      this.overlay = L.layerGroup().addTo(this.map);
    }
    void this.load();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.charts.forEach((chart) => chart.destroy());
    this.map?.remove();
  }

  protected onRadiusChange(event: Event): void {
    this.radiusKm.set(Number((event.target as HTMLSelectElement).value));
    void this.load();
  }

  /** O filtro de ano só afeta o mapa, então não precisa recarregar os dados. */
  protected onSinceYearChange(event: Event): void {
    this.sinceYear.set(Number((event.target as HTMLSelectElement).value));
    const data = this.data();
    if (data) this.renderMap(data);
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

  protected async load(): Promise<void> {
    const request = ++this.requestId;
    this.isLoading.set(true);
    this.loadFailed.set(false);

    try {
      const data = await this.service.getDeforestationAnalysis({ radiusKm: this.radiusKm() });
      if (this.destroyed || request !== this.requestId) return;
      this.data.set(data);
      this.renderYearly(data);
      this.renderDistance(data);
      this.renderScatter(data);
      this.renderMap(data);
    } catch {
      if (!this.destroyed && request === this.requestId) this.loadFailed.set(true);
    } finally {
      if (!this.destroyed && request === this.requestId) this.isLoading.set(false);
    }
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
            label: 'Área desmatada (ha)',
            data: data.yearly.map((item) => item.hectares),
            backgroundColor: 'rgba(207, 96, 67, 0.6)',
            borderColor: COLORS.deforest,
            borderWidth: 1,
            yAxisID: 'y',
            order: 2,
          },
          {
            type: 'line',
            label: 'Avistamentos por 100 câmeras-dia',
            data: data.yearly.map((item) => item.rate),
            borderColor: COLORS.amber,
            backgroundColor: COLORS.amber,
            borderWidth: 3,
            pointRadius: 4,
            tension: 0.3,
            yAxisID: 'y1',
            order: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: LEGEND_LABELS },
          tooltip: {
            callbacks: {
              afterBody: (items) => {
                const year = data.yearly[items[0]?.dataIndex ?? 0];
                return year ? `Fora do habitat: ${numberFormat.format(year.outsideHabitatPct)}%` : '';
              },
            },
          },
        },
        scales: {
          x: { ticks: TICKS, grid: { color: COLORS.grid } },
          y: {
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Hectares desmatados no ano', color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.gridStrong },
          },
          y1: {
            position: 'right',
            min: 0,
            max: 6,
            title: { display: true, text: 'Avist. / 100 câmeras-dia', color: COLORS.muted },
            ticks: TICKS,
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
            label: 'Avistamentos por 100 câmeras-dia',
            data: data.byDistance.map((item) => item.rate),
            backgroundColor: ['#8a3f2b', '#cf6043', '#d9803a', '#d89d28', '#a6ad96', '#78a7a0'],
            borderWidth: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              afterLabel: (context) => `n = ${numberFormat.format(data.byDistance[context.dataIndex]?.cameraDays ?? 0)} câmeras-dia`,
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
            title: { display: true, text: 'Avist. / 100 câmeras-dia', color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.gridStrong },
          },
        },
      },
    });
  }

  private renderScatter(data: DeforestationAnalysis): void {
    const xs = data.scatter.map((point) => point.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const { slope, intercept } = data.regression;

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
            data: [
              { x: minX, y: intercept + slope * minX },
              { x: maxX, y: intercept + slope * maxX },
            ],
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
        plugins: {
          legend: { labels: LEGEND_LABELS },
          tooltip: {
            filter: (item) => item.datasetIndex === 0,
            callbacks: {
              label: (context) => {
                const point = data.scatter[context.dataIndex];
                return point ? `${point.camera}: ${numberFormat.format(point.x)}% desmatado · ${numberFormat.format(point.y)} avist./100 câm.-dia` : '';
              },
            },
          },
        },
        scales: {
          x: {
            title: { display: true, text: `% da área desmatada em ${this.radiusKm()} km`, color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.grid },
          },
          y: {
            min: 0,
            title: { display: true, text: 'Avist. / 100 câmeras-dia', color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.gridStrong },
          },
        },
      },
    });
  }

  private renderMap(data: DeforestationAnalysis): void {
    if (!this.map || !this.overlay) return;
    this.overlay.clearLayers();

    const years = data.polygons.map((polygon) => polygon.year);
    const firstYear = Math.min(...years);
    const lastYear = Math.max(...years);
    const visible = data.polygons.filter((polygon) => polygon.year >= this.sinceYear());
    this.visiblePolygons.set(visible.length);

    for (const polygon of visible) {
      const color = colorForYear(polygon.year, firstYear, lastYear);
      L.polygon(polygon.latlngs, { color, weight: 1, fillColor: color, fillOpacity: 0.55 })
        .bindTooltip(`Desmatamento de ${polygon.year} · ${numberFormat.format(polygon.hectares)} ha`)
        .addTo(this.overlay);
    }

    for (const camera of data.cameras) {
      L.circle([camera.lat, camera.lon], {
        radius: this.radiusKm() * 1000,
        color: '#c8ebff',
        weight: 1.2,
        dashArray: '5 5',
        fillOpacity: 0.04,
        interactive: false,
      }).addTo(this.overlay);
      L.circleMarker([camera.lat, camera.lon], {
        radius: 6,
        color: '#c8ebff',
        weight: 2,
        fillColor: COLORS.macaw,
        fillOpacity: 0.95,
      })
        .bindTooltip(camera.id)
        .addTo(this.overlay);
    }

    if (!this.hasFittedMap) {
      this.hasFittedMap = true;
      this.map.fitBounds(L.latLngBounds(data.cameras.map((camera) => [camera.lat, camera.lon] as [number, number])), {
        padding: [30, 30],
      });
    }
  }
}
