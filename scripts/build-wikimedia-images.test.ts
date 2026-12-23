import { describe, expect, it } from 'vitest';
import { main, parseArgs, type ImportDependencies } from './build-wikimedia-images';
import type { CityImage } from '../src/lib/types';
import { normalizeCommonsPhoto } from '../src/lib/wikimediaPhoto';

const article = {
  title: 'Austin, Texas',
  coordinates: [{ lat: 30.2672, lon: -97.7431, globe: 'earth' }],
  pageimage: 'Austin skyline.jpg'
};

const file = {
  title: 'File:Austin skyline.jpg',
  imagerepository: 'local',
  imageinfo: [
    {
      width: 2400,
      height: 1200,
      mime: 'image/jpeg',
      thumburl:
        'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Austin.jpg/1600px-Austin.jpg',
      descriptionurl: 'https://commons.wikimedia.org/wiki/File:Austin_skyline.jpg',
      extmetadata: {
        Artist: { value: '<a href="//example.org">Jane &amp; Jos&#233;</a>' },
        ObjectName: { value: 'Downtown Austin' },
        LicenseShortName: { value: 'CC BY-SA 4.0' },
        LicenseUrl: { value: 'http://creativecommons.org/licenses/by-sa/4.0/' }
      }
    }
  ]
};

function response(pages: unknown[]) {
  return new Response(JSON.stringify({ query: { pages } }));
}

function dependencies(fetch: typeof globalThis.fetch, manifest: Record<string, CityImage> = {}) {
  const writes: Array<Record<string, CityImage>> = [];
  return {
    writes,
    deps: {
      fetch,
      readJson: async <T>(path: string) =>
        (path.endsWith('apartment-list-rents.json')
          ? { cities: { 'Austin, TX': {}, 'Boston, MA': {} } }
          : structuredClone(manifest)) as T,
      writeManifest: async (data) => {
        writes.push(structuredClone(data));
        return Object.keys(data).length;
      },
      sleep: async () => {}
    } satisfies ImportDependencies
  };
}

describe('Wikimedia city images', () => {
  it('checkpoints accepted photos and preserves them when a later request fails', async () => {
    let calls = 0;
    const { deps, writes } = dependencies(async () => {
      calls += 1;
      if (calls === 1) return response([article]);
      if (calls === 2) return response([file]);
      return new Response(null, { status: 500 });
    });
    await expect(main(deps, [])).rejects.toThrow('request failed (500)');
    expect(writes).toHaveLength(1);
    expect(writes[0]['Austin, TX'].source).toBe('wikimedia');
  });

  it('keeps existing photos by default and rejects duplicate photos for other cities', async () => {
    const existing = normalizeCommonsPhoto(file, 'Austin, TX', (html) => html);
    if (!existing) throw new Error('Invalid fixture');
    const calls: string[] = [];
    const { deps, writes } = dependencies(
      async (input) => {
        const url = new URL(String(input));
        calls.push(url.searchParams.get('titles') ?? '');
        return url.hostname === 'en.wikipedia.org'
          ? response([
              {
                ...article,
                title: 'Boston, Massachusetts',
                coordinates: [{ lat: 42.3601, lon: -71.0589, globe: 'earth' }]
              }
            ])
          : response([file]);
      },
      { 'Austin, TX': existing }
    );
    await main(deps, []);
    expect(calls[0]).toBe('Boston, Massachusetts');
    expect(writes).toHaveLength(0);
  });

  it('retries rate limiting and fails malformed responses without changing the manifest', async () => {
    let calls = 0;
    const { deps, writes } = dependencies(async () => {
      calls += 1;
      return calls === 1 ? new Response(null, { status: 429 }) : new Response('{}');
    });
    await expect(main(deps, ['--city=Austin, TX'])).rejects.toThrow('Invalid Wikimedia response');
    expect(calls).toBe(2);
    expect(writes).toHaveLength(0);
    expect(() => parseArgs(['--city='])).toThrow('malformed');
    await expect(main(deps, ['--city=Imaginary, TX'])).rejects.toThrow('Unknown bundled city');
  });
});
