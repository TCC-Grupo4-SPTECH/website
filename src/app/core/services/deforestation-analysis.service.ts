import { Injectable } from '@angular/core';
import type { AnalysisCamera, AnalysisKpi, AnalysisTable } from './analysis.types';

/** Resposta de GET /dashboard/analysis/deforestation (dados reais: MySQL + GeoJSON do S3). */
export interface DeforestationAnalysis {
  radiusKm: number;
  kpis: AnalysisKpi[];
  yearly: { year: number; sightings: number; outsideHabitatPct: number | null }[];
  byDistance: { band: string; count: number; share: number }[];
  scatter: { camera: string; x: number; y: number; distanceBand?: string }[];
  regression: { slope: number; intercept: number; r: number } | null;
  cameras: AnalysisCamera[];
  table: AnalysisTable;
  insights: string[];
  source: { sightings: number; polygons: number; areas: number; hectares: number; loadedAt: string };
}

@Injectable({ providedIn: 'root' })
export class DeforestationAnalysisService {
  async getAnalysis(radiusKm: number): Promise<DeforestationAnalysis> {
    const response = await fetch(`/dashboard/analysis/deforestation?radiusKm=${radiusKm}`);
    if (!response.ok) throw new Error(`Could not load deforestation analysis (${response.status})`);
    return ((await response.json()) as { data: DeforestationAnalysis }).data;
  }
}
