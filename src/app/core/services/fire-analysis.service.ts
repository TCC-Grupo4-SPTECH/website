import { Injectable } from '@angular/core';
import type { AnalysisCamera, AnalysisKpi, AnalysisTable } from './analysis.types';

interface DailyFireIndex {
  date: string;
  values: Map<number, number>;
}

export interface FireIndexSummary {
  date: string;
  averageIndex: number | null;
  topCells: { cell: string; index: number }[];
}

export interface FireAnalysis {
  year: number;
  radiusKm: number;
  kpis: AnalysisKpi[];
  monthly: { month: number; fires: number | null; sightings: number | null; sightingsPrevYear: number }[];
  byDistance: { band: string; rate: number; cameraDays: number }[];
  hotspots: { lat: number; lon: number; date: string; frp: number }[];
  cameras: AnalysisCamera[];
  table: AnalysisTable;
  insights: string[];
}

export interface FireFilters {
  year: number;
  radiusKm: number;
}

@Injectable({ providedIn: 'root' })
export class FireAnalysisService {
  async getFireAnalysis(filters: FireFilters): Promise<FireAnalysis> {
    const params = new URLSearchParams({ year: String(filters.year), radiusKm: String(filters.radiusKm) });
    const response = await fetch(`/dashboard/analysis/fire?${params}`);
    if (!response.ok) throw new Error(`Could not load fire analysis (${response.status})`);
    return (await response.json() as { data: FireAnalysis }).data;
  }

  async getDailyFireIndex(signal: AbortSignal): Promise<DailyFireIndex | null> {
    const response = await fetch('/dashboard/analysis/fire/index', { signal });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load daily fire index (${response.status})`);

    const { data } = await response.json() as { data: { date: string; rows: Record<string, string>[] } };
    const values = new Map<number, number>();
    for (const row of data.rows) {
      const rawIndex = row['probabilidade_deteccao']?.trim();
      if (!/^\d+$/.test(row['celula']) || !rawIndex) continue;
      const index = Number(rawIndex);
      if (Number.isFinite(index) && index >= 0 && index <= 1) {
        values.set(Number(row['celula']), index);
      }
    }
    return { date: data.date, values };
  }

  async getDailyFireIndexSummary(): Promise<FireIndexSummary | null> {
    const response = await fetch('/dashboard/analysis/fire/index/summary');
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load the daily fire index summary (${response.status})`);
    return (await response.json() as { data: FireIndexSummary }).data;
  }
}
