import { afterEach, describe, expect, it, vi } from 'vitest';
import { SightingDetectionService } from './sighting-detection.service';

describe('SightingDetectionService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sends image and six-decimal coordinates to the detection endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ arara_presente: true, url_s3: '' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const file = new File(['image'], 'macaw.jpg', { type: 'image/jpeg' });

    await new SightingDetectionService().detect(file, -20.09224, -56.41539);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/detectar');
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = request.body as FormData;
    expect(body.get('lat')).toBe('-20.092240');
    expect(body.get('long')).toBe('-56.415390');
    expect(body.get('file')).toMatchObject({ name: 'macaw.jpg', type: 'image/jpeg' });
  });
});
