import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import * as L from 'leaflet';
import { Chart, ChartConfiguration, Plugin } from 'chart.js';
import { AnalysisMockService, FireAnalysis } from '../../../core/services/analysis-mock.service';
import {
  COLORS,
  LEGEND_LABELS,
  MONTH_LABELS,
  TICKS,
  createBaseMap,
  downloadCsv,
  numberFormat,
} from '../../../core/shared/analysis-theme';

/** Faixa sombreada na temporada de fogo do Pantanal (julho a outubro). */
const fireSeasonPlugin: Plugin = {
  id: 'fireSeason',
  beforeDatasetsDraw(chart) {
    const x = chart.scales['x'];
    if (!x) return;
    const half = (x.getPixelForValue(1) - x.getPixelForValue(0)) / 2;
    const left = x.getPixelForValue(6) - half;
    const right = x.getPixelForValue(9) + half;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(224, 100, 58, 0.08)';
    ctx.fillRect(left, top, right - left, bottom - top);
    ctx.fillStyle = '#e0a07f';
    ctx.font = '11px Georgia';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Temporada de fogo', (left + right) / 2, top + 6);
    ctx.restore();
  },
};

/** Linha vertical na semana 0, o momento do primeiro foco de calor. */
const firstFirePlugin: Plugin = {
  id: 'firstFire',
  afterDatasetsDraw(chart) {
    const x = chart.scales['x'];
    if (!x) return;
    const position = x.getPixelForValue(8);
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = COLORS.fire;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(position, top);
    ctx.lineTo(position, bottom);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#e0a07f';
    ctx.font = '11px Georgia';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(' 1º foco a ≤ 10 km', position, top + 4);
    ctx.restore();
  },
};

@Component({
  selector: 'app-fire-analysis',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './fire-analysis.html',
  styleUrls: ['../analysis-shared.scss', './fire-analysis.scss'],
})
export class FireAnalysisPage implements AfterViewInit, OnDestroy {
  @ViewChild('mapElement') private readonly mapElement?: ElementRef<HTMLDivElement>;
  @ViewChild('monthlyCanvas') private readonly monthlyCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('eventCanvas') private readonly eventCanvas?: ElementRef<HTMLCanvasElement>;
  @ViewChild('distanceCanvas') private readonly distanceCanvas?: ElementRef<HTMLCanvasElement>;

  protected readonly years = [2026, 2025, 2024];
  protected readonly radii = [5, 10, 25];
  protected readonly year = signal(2026);
  protected readonly radiusKm = signal(10);
  protected readonly data = signal<FireAnalysis | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly loadFailed = signal(false);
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

  protected onYearChange(event: Event): void {
    this.year.set(Number((event.target as HTMLSelectElement).value));
    void this.load();
  }

  protected onRadiusChange(event: Event): void {
    this.radiusKm.set(Number((event.target as HTMLSelectElement).value));
    void this.load();
  }

  protected exportCsv(): void {
    const data = this.data();
    if (!data) return;
    downloadCsv(
      `queimadas-por-camera-${this.year()}.csv`,
      ['Câmera', ...data.table.columns, 'Situação'],
      data.table.rows.map((row) => [row.camera, ...row.cells, row.statusLabel]),
    );
  }

  protected async load(): Promise<void> {
    const request = ++this.requestId;
    this.isLoading.set(true);
    this.loadFailed.set(false);

    try {
      const data = await this.service.getFireAnalysis({ year: this.year(), radiusKm: this.radiusKm() });
      if (this.destroyed || request !== this.requestId) return;
      this.data.set(data);
      this.renderMonthly(data);
      this.renderEventStudy(data);
      this.renderDistance(data);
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

  private renderMonthly(data: FireAnalysis): void {
    this.replaceChart(this.monthlyCanvas, {
      type: 'bar',
      data: {
        labels: MONTH_LABELS,
        datasets: [
          {
            type: 'bar',
            label: 'Focos de calor',
            data: data.monthly.map((item) => item.fires),
            backgroundColor: 'rgba(224, 100, 58, 0.55)',
            borderColor: COLORS.fire,
            borderWidth: 1,
            yAxisID: 'y',
            order: 2,
          },
          {
            type: 'line',
            label: 'Avistamentos (ano selecionado)',
            data: data.monthly.map((item) => item.sightings),
            borderColor: COLORS.amber,
            backgroundColor: COLORS.amber,
            borderWidth: 3,
            pointRadius: 3,
            tension: 0.32,
            yAxisID: 'y1',
            order: 1,
          },
          {
            type: 'line',
            label: 'Avistamentos (ano anterior)',
            data: data.monthly.map((item) => item.sightingsPrevYear),
            borderColor: COLORS.teal,
            backgroundColor: COLORS.teal,
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.32,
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
          x: { ticks: { ...TICKS, autoSkip: false, maxRotation: 0 }, grid: { color: COLORS.grid } },
          y: {
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Focos de calor', color: COLORS.muted },
            ticks: { ...TICKS, precision: 0 },
            grid: { color: COLORS.gridStrong },
          },
          y1: {
            position: 'right',
            beginAtZero: true,
            title: { display: true, text: 'Avistamentos', color: COLORS.muted },
            ticks: { ...TICKS, precision: 0 },
            grid: { drawOnChartArea: false },
          },
        },
      },
      plugins: [fireSeasonPlugin],
    });
  }

  private renderEventStudy(data: FireAnalysis): void {
    const label = (week: number) => (week > 0 ? `+${week}` : String(week));
    this.replaceChart(this.eventCanvas, {
      type: 'line',
      data: {
        labels: data.eventStudy.map((item) => label(item.week)),
        datasets: [
          { label: 'Limite inferior', data: data.eventStudy.map((item) => item.low), borderWidth: 0, pointRadius: 0, fill: false },
          {
            label: 'Intervalo de confiança (95%)',
            data: data.eventStudy.map((item) => item.high),
            borderWidth: 0,
            pointRadius: 0,
            backgroundColor: 'rgba(216, 157, 40, 0.18)',
            fill: '-1',
          },
          {
            label: 'Índice de avistamentos',
            data: data.eventStudy.map((item) => item.index),
            borderColor: COLORS.amber,
            backgroundColor: COLORS.amber,
            borderWidth: 3,
            pointRadius: 3,
            tension: 0.3,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { ...LEGEND_LABELS, filter: (item) => item.text !== 'Limite inferior' } },
          tooltip: { filter: (item) => item.dataset.label === 'Índice de avistamentos' },
        },
        scales: {
          x: {
            title: { display: true, text: 'Semanas desde o primeiro foco', color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.grid },
          },
          y: {
            min: 40,
            max: 120,
            title: { display: true, text: 'Índice (100 = média anterior)', color: COLORS.muted },
            ticks: TICKS,
            grid: { color: COLORS.gridStrong },
          },
        },
      },
      plugins: [firstFirePlugin],
    });
  }

  private renderDistance(data: FireAnalysis): void {
    this.replaceChart(this.distanceCanvas, {
      type: 'bar',
      data: {
        labels: data.byDistance.map((item) => item.band),
        datasets: [
          {
            label: 'Avistamentos por 100 câmeras-dia',
            data: data.byDistance.map((item) => item.rate),
            backgroundColor: ['#e0643a', '#d9803a', '#d89d28', '#a6ad96', '#78a7a0'],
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
            title: { display: true, text: 'Distância ao foco de calor mais próximo', color: COLORS.muted },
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

  private renderMap(data: FireAnalysis): void {
    if (!this.map || !this.overlay) return;
    this.overlay.clearLayers();

    for (const spot of data.hotspots) {
      L.circleMarker([spot.lat, spot.lon], {
        radius: 3 + Math.min(4, spot.frp / 30),
        color: '#ffb36b',
        weight: 0.5,
        fillColor: COLORS.fire,
        fillOpacity: 0.75,
      })
        .bindTooltip(`Foco em ${spot.date} · FRP ${numberFormat.format(spot.frp)} MW`)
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
        .bindTooltip(camera.id, { permanent: false })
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
