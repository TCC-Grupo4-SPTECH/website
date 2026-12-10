import { TestBed } from '@angular/core/testing';
import * as L from 'leaflet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SightingFeatureCollection, SightingGeoJsonService } from '../../core/services/sighting-geojson.service';
import { Dashboard } from './dashboard';

describe('Dashboard deforestation loading', () => {
  let dashboard: Dashboard;
  let frames: FrameRequestCallback[];
  let layer: L.GeoJSON;
  const collection: SightingFeatureCollection = {
    type: 'FeatureCollection',
    features: Array.from({ length: 41 }, () => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      properties: {},
    })),
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{
        provide: SightingGeoJsonService,
        useValue: { getSightingsGeoJson: vi.fn().mockResolvedValue(collection) },
      }],
    });
    dashboard = TestBed.runInInjectionContext(() => new Dashboard());
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    layer = L.geoJSON(undefined, {
      style: feature => dashboard['getSightingStyle'](feature!),
    });
    dashboard['sightingLayer'] = layer;
  });

  afterEach(() => {
    dashboard.ngOnDestroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function completeFrames(): Promise<void> {
    await Promise.resolve();
    while (frames.length) frames.shift()!(0);
  }

  it('stops loading after all batches have been drawn', async () => {
    const load = dashboard['loadOriginalMapLayer']();
    await completeFrames();
    await load;

    expect(layer.getLayers()).toHaveLength(41);
    expect(dashboard['loadedDeforestationAreas']()).toBe(41);
    expect(dashboard['isLoadingDeforestation']()).toBe(false);
    expect(dashboard['deforestationLoadFailed']()).toBe(false);
  });

  it('stops loading on a later drawing error and allows a retry', async () => {
    const addData = layer.addData.bind(layer);
    vi.spyOn(layer, 'addData').mockImplementation(data => {
      if (layer.getLayers().length === 40) throw new Error('Invalid geometry');
      return addData(data);
    });
    const load = dashboard['loadOriginalMapLayer']();
    await Promise.resolve();
    frames.shift()!(0);
    expect(layer.getLayers()).toHaveLength(40);
    expect(() => frames.shift()!(0)).not.toThrow();
    await load;

    expect(dashboard['isLoadingDeforestation']()).toBe(false);
    expect(dashboard['deforestationLoadFailed']()).toBe(true);

    vi.restoreAllMocks();
    dashboard['retryDeforestation']();
    expect(layer.getLayers()).toHaveLength(0);
    await completeFrames();
    await Promise.resolve();

    expect(dashboard['isLoadingDeforestation']()).toBe(false);
    expect(dashboard['deforestationLoadFailed']()).toBe(false);
    expect(layer.getLayers()).toHaveLength(41);
  });

  it('draws GeoJSON features whose properties are null', async () => {
    TestBed.inject(SightingGeoJsonService).getSightingsGeoJson = vi.fn().mockResolvedValue({
      ...collection,
      features: [{ ...collection.features[0], properties: null }],
    });
    const load = dashboard['loadOriginalMapLayer']();
    await completeFrames();
    await load;

    expect(layer.getLayers()).toHaveLength(1);
    expect(dashboard['isLoadingDeforestation']()).toBe(false);
    expect(dashboard['deforestationLoadFailed']()).toBe(false);
  });
});
