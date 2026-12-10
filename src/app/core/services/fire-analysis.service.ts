import { Injectable } from '@angular/core';
import type { AnalysisCamera, AnalysisKpi, AnalysisTable } from './analysis.types';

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
}
