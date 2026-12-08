import { Injectable } from '@angular/core';
import type { AnalysisCamera, AnalysisKpi, AnalysisTable, Status } from './analysis.types';

/*
 * DADOS SIMULADOS — usados só pela tela de queimadas (ainda sem fonte de dados real).
 * Cada método abaixo representa um endpoint futuro do back. Quando os dados reais existirem,
 * basta trocar o corpo por um fetch() mantendo o mesmo formato de retorno:
 *   getFireAnalysis -> GET /dashboard/analysis/fire?year=&radiusKm=
 */

const nf = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (value: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${nf.format(Math.abs(value))}`;
const signed2 = (value: number): string => `${value < 0 ? '−' : '+'}${nf2.format(Math.abs(value))}`;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const sum = (values: (number | null)[]): number => values.reduce<number>((total, value) => total + (value ?? 0), 0);

export interface DistanceBand {
  band: string;
  /** Avistamentos por 100 câmeras-dia (normaliza pelo esforço de amostragem). */
  rate: number;
  cameraDays: number;
}

// ---------------------------------------------------------------- Queimadas

export interface FireFilters {
  year: number;
  radiusKm: number;
}

export interface FireAnalysis {
  kpis: AnalysisKpi[];
  monthly: { month: number; fires: number | null; sightings: number | null; sightingsPrevYear: number }[];
  /** Semanas relativas ao primeiro foco de calor próximo; índice 100 = média das 8 semanas anteriores. */
  eventStudy: { week: number; index: number; low: number; high: number }[];
  byDistance: DistanceBand[];
  hotspots: { lat: number; lon: number; date: string; frp: number }[];
  cameras: AnalysisCamera[];
  table: AnalysisTable;
  insights: string[];
}

// ------------------------------------------------------------------ Base

const CAMERAS: AnalysisCamera[] = [
  { id: 'CAM-01', lat: -18.95, lon: -57.7 },
  { id: 'CAM-02', lat: -19.1, lon: -57.45 },
  { id: 'CAM-03', lat: -19.55, lon: -57.05 },
  { id: 'CAM-04', lat: -19.75, lon: -56.8 },
  { id: 'CAM-05', lat: -20.15, lon: -56.9 },
  { id: 'CAM-06', lat: -20.35, lon: -56.55 },
  { id: 'CAM-07', lat: -18.55, lon: -56.3 },
  { id: 'CAM-08', lat: -18.25, lon: -56.0 },
  { id: 'CAM-09', lat: -19.3, lon: -56.55 },
  { id: 'CAM-10', lat: -18.8, lon: -56.2 },
];

/** Gerador pseudoaleatório com semente: o mock é sempre igual a cada recarga. */
function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------- Dados: queimadas

const YEAR_FACTOR: Record<number, number> = { 2023: 0.55, 2024: 1.9, 2025: 0.72, 2026: 1 };
const RADIUS_FACTOR: Record<number, number> = { 5: 0.55, 10: 1, 25: 1.9 };
const BASE_FIRES = [42, 28, 35, 61, 118, 342, 890, 1610, 1180, 764, 295, 140];
const BASE_SIGHTINGS = [64, 58, 61, 70, 77, 83, 71, 49, 38, 52, 66, 60];
const PREV_SIGHTINGS = [60, 55, 59, 66, 72, 80, 84, 79, 74, 68, 63, 59];

/** [câmera, focos ≤10 km no ano, avistamentos 30 dias antes, avistamentos 30 dias depois do 1º foco] */
const FIRE_BY_CAMERA: [string, number, number, number][] = [
  ['CAM-03', 41, 18, 7],
  ['CAM-05', 33, 15, 7],
  ['CAM-01', 27, 12, 7],
  ['CAM-09', 22, 10, 6],
  ['CAM-07', 19, 14, 10],
  ['CAM-02', 11, 16, 13],
  ['CAM-10', 8, 12, 10],
  ['CAM-06', 6, 13, 12],
  ['CAM-08', 2, 11, 11],
  ['CAM-04', 0, 9, 10],
];

/** Semanas -8 … +8 em relação ao primeiro foco de calor a até 10 km da câmera. */
const EVENT_INDEX = [100, 101, 99, 102, 98, 100, 101, 99, 94, 82, 73, 68, 63, 64, 68, 73, 78];

const FIRE_DISTANCE: DistanceBand[] = [
  { band: '0–5 km', rate: 1.1, cameraDays: 1840 },
  { band: '5–10 km', rate: 2.0, cameraDays: 2630 },
  { band: '10–25 km', rate: 3.4, cameraDays: 7120 },
  { band: '25–50 km', rate: 4.6, cameraDays: 9840 },
  { band: '> 50 km', rate: 5.1, cameraDays: 6210 },
];

function buildHotspotPool(): { lat: number; lon: number; month: number; day: number; frp: number }[] {
  const random = createRandom(7);
  const pool: { lat: number; lon: number; month: number; day: number; frp: number }[] = [];
  const add = (lat: number, lon: number) =>
    pool.push({
      lat,
      lon,
      month: 6 + Math.floor(random() * 6),
      day: 1 + Math.floor(random() * 28),
      frp: Math.round((8 + random() * 120) * 10) / 10,
    });

  for (const [id, fires] of FIRE_BY_CAMERA) {
    const camera = CAMERAS.find((item) => item.id === id);
    if (!camera) continue;
    for (let i = 0; i < Math.min(24, Math.round(fires * 0.6)); i++) {
      const angle = random() * Math.PI * 2;
      const distance = 0.02 + random() * 0.07;
      add(camera.lat + Math.sin(angle) * distance, camera.lon + Math.cos(angle) * distance);
    }
  }
  for (let i = 0; i < 90; i++) {
    const camera = CAMERAS[Math.floor(random() * CAMERAS.length)];
    const angle = random() * Math.PI * 2;
    const distance = 0.12 + random() * 0.4;
    add(camera.lat + Math.sin(angle) * distance, camera.lon + Math.cos(angle) * distance);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

const HOTSPOT_POOL = buildHotspotPool();

@Injectable({ providedIn: 'root' })
export class AnalysisMockService {
  async getFireAnalysis({ year, radiusKm }: FireFilters): Promise<FireAnalysis> {
    await wait(450); // simula a latência da API

    const factor = YEAR_FACTOR[year] ?? 1;
    const radiusFactor = RADIUS_FACTOR[radiusKm] ?? 1;
    const isPartialYear = year === new Date().getFullYear();

    const monthly = BASE_FIRES.map((fires, index) => {
      const missing = isPartialYear && index === 11;
      return {
        month: index + 1,
        fires: missing ? null : Math.round(fires * factor),
        sightings: missing ? null : Math.round((BASE_SIGHTINGS[index] ?? 0) * (1 - (factor - 1) * 0.12)),
        sightingsPrevYear: PREV_SIGHTINGS[index] ?? 0,
      };
    });

    const totalFires = sum(monthly.map((item) => item.fires));
    const totalSightings = sum(monthly.map((item) => item.sightings));
    const previousFactor = YEAR_FACTOR[year - 1] ?? factor;
    const firesGrowth = (factor / previousFactor - 1) * 100;

    const exposedPercentage = Math.min(95, 27.4 * radiusFactor * (0.5 + 0.5 * factor));
    const exposedSightings = Math.round((totalSightings * exposedPercentage) / 100);

    const rows = FIRE_BY_CAMERA.map(([camera, fires, before, after]) => {
      const variation = Math.round(((after - before) / before) * 100);
      const status: Status = variation <= -40 ? 'alert' : variation <= -15 ? 'warn' : 'ok';
      return {
        camera,
        cells: [
          String(Math.round(fires * radiusFactor * factor)),
          String(before),
          String(after),
          `${variation > 0 ? '+' : variation < 0 ? '−' : ''}${Math.abs(variation)}%`,
        ],
        status,
        statusLabel: status === 'alert' ? 'Queda forte' : status === 'warn' ? 'Queda moderada' : 'Estável',
      };
    });

    const totalBefore = FIRE_BY_CAMERA.reduce((total, row) => total + row[2], 0);
    const totalAfter = FIRE_BY_CAMERA.reduce((total, row) => total + row[3], 0);
    const afterChange = ((totalAfter - totalBefore) / totalBefore) * 100;
    const exposedCameras = rows.filter((row) => Number(row.cells[0]) > 0).length;

    const eventStudy = EVENT_INDEX.map((index, position) => {
      const week = position - 8;
      const interval = week < 0 ? 3 : 4 + 0.9 * week;
      return { week, index, low: index - interval, high: index + interval };
    });
    const fallAverage = EVENT_INDEX.slice(9, 13).reduce((total, value) => total + value, 0) / 4;
    const hotspotCount = Math.round((HOTSPOT_POOL.length * factor) / 1.9);

    return {
      kpis: [
        {
          label: 'FOCOS DE CALOR NO ANO',
          value: nf.format(totalFires),
          hint: `${signed(firesGrowth)}% em relação a ${year - 1}`,
          tone: firesGrowth > 0 ? 'alert' : 'positive',
        },
        {
          label: `AVISTAMENTOS A ATÉ ${radiusKm} KM DE FOCOS`,
          value: `${nf.format(exposedPercentage)}%`,
          hint: `${nf.format(exposedSightings)} de ${nf.format(totalSightings)} avistamentos em ${year}`,
          tone: 'neutral',
        },
        {
          label: 'QUEDA APÓS O FOGO (30 DIAS)',
          value: `${signed(afterChange)}%`,
          hint: `avistamentos por câmera, depois vs. antes do 1º foco a até 10 km`,
          tone: afterChange < 0 ? 'alert' : 'neutral',
        },
        {
          label: 'CORRELAÇÃO FOCOS × AVISTAMENTOS',
          value: `r = ${signed2(-0.62)}`,
          hint: 'mais forte com defasagem de 1 mês (mesmo mês: r = −0,31)',
          tone: 'neutral',
        },
        {
          label: 'CÂMERAS EXPOSTAS',
          value: `${exposedCameras} de ${FIRE_BY_CAMERA.length}`,
          hint: `com ao menos 1 foco a até ${radiusKm} km no ano`,
          tone: 'neutral',
        },
        {
          label: 'DIAS SEM CHUVA',
          value: '23 dias',
          hint: 'sequência atual na região de Corumbá (WeatherAPI)',
          tone: 'alert',
        },
      ],
      monthly,
      eventStudy,
      byDistance: FIRE_DISTANCE,
      hotspots: HOTSPOT_POOL.slice(0, hotspotCount).map((spot) => ({
        lat: spot.lat,
        lon: spot.lon,
        date: `${String(spot.day).padStart(2, '0')}/${String(spot.month).padStart(2, '0')}/${year}`,
        frp: spot.frp,
      })),
      cameras: CAMERAS,
      table: {
        columns: [`Focos a ≤ ${radiusKm} km`, 'Avist. 30 d antes', 'Avist. 30 d depois', 'Variação'],
        rows,
      },
      insights: [
        `Nas 4 semanas seguintes ao primeiro foco a até 10 km, os avistamentos caem para cerca de ${Math.round(fallAverage)}% do nível anterior e chegam a ${EVENT_INDEX[16]}% após 8 semanas.`,
        'A associação é mais forte com defasagem de 1 mês (r = −0,62) do que no mesmo mês (r = −0,31): o efeito aparece depois do fogo, não durante.',
        'As câmeras CAM-03, CAM-05, CAM-01 e CAM-09 concentram as maiores quedas (−40% a −61%) e também a maior contagem de focos.',
        'Atenção: queda de registros também pode ser câmera desligada ou danificada durante o fogo. Todas as taxas já são normalizadas por câmera-dia.',
      ],
    };
  }
}
