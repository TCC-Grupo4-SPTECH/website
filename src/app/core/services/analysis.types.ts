/** Tipos compartilhados pelas telas de análise (queimadas e desmatamento). */

export type Tone = 'neutral' | 'alert' | 'positive';
export type Status = 'alert' | 'warn' | 'ok';

export interface AnalysisKpi {
  label: string;
  value: string;
  hint: string;
  tone: Tone;
}

export interface AnalysisCamera {
  id: string;
  lat: number;
  lon: number;
  percent?: number;
  hectares?: number;
  sightings?: number;
  outsideHabitatPct?: number | null;
  distanceKm?: number;
  distanceBand?: string;
}

export interface AnalysisTableRow {
  camera: string;
  cells: string[];
  status: Status;
  statusLabel: string;
}

export interface AnalysisTable {
  columns: string[];
  rows: AnalysisTableRow[];
}
