import { decodeHTML } from 'entities';
import { describe, expect, it } from 'vitest';
import {
  articleTitle,
  fetchArticlePhoto,
  matchesArticle,
  normalizeCommonsPhoto,
  photoTitles
} from './wikimediaPhoto';

const AUSTIN = [30.2672, -97.7431] as const;
const plainText = (html: string) => decodeHTML(html.replace(/<[^>]*>/g, ' '));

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

describe('Wikipedia city photos', () => {
  it('requires the exact city/state article and nearby coordinates', () => {
    expect(matchesArticle(article, 'Austin, TX', AUSTIN)).toBe(true);
    expect(matchesArticle({ ...article, title: 'Austin' }, 'Austin, TX', AUSTIN)).toBe(true);
    expect(matchesArticle({ ...article, title: 'Austin, Minnesota' }, 'Austin, TX', AUSTIN)).toBe(
      false
    );
    expect(
      matchesArticle(
        { ...article, coordinates: [{ lat: 44, lon: -93, globe: 'earth' }] },
        'Austin, TX',
        AUSTIN
      )
    ).toBe(false);
    expect(
      matchesArticle({ ...article, pageprops: { disambiguation: '' } }, 'Austin, TX', AUSTIN)
    ).toBe(false);
    expect(articleTitle('Urban Honolulu, HI')).toBe('Honolulu, Hawaii');
    expect(articleTitle('Washington, DC')).toBe('Washington, D.C.');
  });

  it('accepts an article without a position only under its full title', () => {
    const unplaced = { ...article, coordinates: undefined };
    expect(matchesArticle(unplaced, 'Austin, TX', AUSTIN)).toBe(true);
    expect(matchesArticle({ ...unplaced, title: 'Austin' }, 'Austin, TX', AUSTIN)).toBe(false);
    expect(matchesArticle({ ...article, title: 'Austin' }, 'Austin, TX')).toBe(false);
    expect(matchesArticle({ title: 'Washington Township, New Jersey' }, 'Washington, NJ')).toBe(
      false
    );
  });

  it('prioritizes the lead photograph and excludes maps, flags and collages', () => {
    expect(
      photoTitles({
        ...article,
        images: [
          { title: 'File:Austin skyline.jpg' },
          { title: 'File:Flag of Austin.png' },
          { title: 'File:Austin collage.jpg' },
          { title: 'File:Austin map.png' },
          { title: 'File:Downtown Austin Interstate highway.jpg' },
          { title: 'File:Seal of Austin.svg' },
          { title: 'File:Austin downtown.jpg' }
        ]
      })
    ).toEqual(['File:Austin skyline.jpg', 'File:Austin downtown.jpg']);
  });

  it('keeps escaped credit text and a recognized, HTTPS license', () => {
    const image = normalizeCommonsPhoto(file, 'Austin, TX', plainText);
    expect(image).toMatchObject({
      source: 'wikimedia',
      photographerName: 'Jane & José',
      title: 'Downtown Austin',
      licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/'
    });
    expect(
      normalizeCommonsPhoto(
        {
          ...file,
          imageinfo: [
            {
              ...file.imageinfo[0],
              extmetadata: {
                ...file.imageinfo[0].extmetadata,
                LicenseUrl: { value: 'https://evil.example/licenses/by/4.0/' }
              }
            }
          ]
        },
        'Austin, TX',
        plainText
      )
    ).toBeNull();
  });

  it('rejects non-landscape, undersized, uncredited or disputed photos', () => {
    for (const changes of [
      { width: 900 },
      { height: 2300 },
      { mime: 'image/svg+xml' },
      { extmetadata: { ...file.imageinfo[0].extmetadata, DateTimeOriginal: { value: '1891' } } },
      { extmetadata: {} },
      {
        extmetadata: {
          ...file.imageinfo[0].extmetadata,
          Categories: { value: 'American football games in Oregon' }
        }
      },
      {
        extmetadata: {
          ...file.imageinfo[0].extmetadata,
          Categories: { value: 'Deletion requests November 2026' }
        }
      }
    ]) {
      expect(
        normalizeCommonsPhoto(
          { ...file, imageinfo: [{ ...file.imageinfo[0], ...changes }] },
          'Austin, TX',
          plainText
        )
      ).toBeNull();
    }
  });

  it('preserves CC0 and public-domain terms when the source omits the license URL', () => {
    for (const [license, path] of [
      ['CC0', 'zero'],
      ['Public domain', 'mark']
    ]) {
      const image = normalizeCommonsPhoto(
        {
          ...file,
          imageinfo: [
            {
              ...file.imageinfo[0],
              extmetadata: {
                Artist: { value: 'City photographer' },
                LicenseShortName: { value: license },
                Copyrighted: { value: 'False' }
              }
            }
          ]
        },
        'Austin, TX',
        plainText
      );
      expect(image).toMatchObject({
        licenseName: license,
        licenseUrl: `https://creativecommons.org/publicdomain/${path}/1.0/`
      });
    }
  });

  it('accepts CC0 files that link to the license deed and are marked copyrighted', () => {
    const image = normalizeCommonsPhoto(
      {
        ...file,
        imageinfo: [
          {
            ...file.imageinfo[0],
            extmetadata: {
              Artist: { value: 'City photographer' },
              LicenseShortName: { value: 'CC0' },
              LicenseUrl: { value: 'http://creativecommons.org/publicdomain/zero/1.0/deed.en' },
              Copyrighted: { value: 'True' }
            }
          }
        ]
      },
      'Austin, TX',
      plainText
    );
    expect(image).toMatchObject({
      licenseName: 'CC0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
    });
  });

  it('finds a credited photo for a place outside the catalog', async () => {
    const asked: URL[] = [];
    const answers = [[article], [{ ...file, imagerepository: 'shared' }]];
    const fetcher = (async (input: RequestInfo | URL) => {
      asked.push(new URL(String(input)));
      return Response.json({ query: { pages: answers[asked.length - 1] } });
    }) as typeof fetch;
    const image = await fetchArticlePhoto(
      { city: 'Austin', state: 'TX', lat: AUSTIN[0], lng: AUSTIN[1] },
      fetcher,
      plainText
    );
    expect(image).toMatchObject({ id: 'File:Austin skyline.jpg', photographerName: 'Jane & José' });
    expect(asked.map((url) => [url.origin, url.searchParams.get('titles')])).toEqual([
      ['https://en.wikipedia.org', 'Austin, Texas'],
      ['https://en.wikipedia.org', 'File:Austin skyline.jpg']
    ]);
  });

  it('finds nothing for a namesake article, or for a file kept only on Wikipedia', async () => {
    const answer = (...answers: unknown[][]) =>
      (async () => Response.json({ query: { pages: answers.shift() ?? [] } })) as typeof fetch;
    const place = { city: 'Austin', state: 'TX', lat: 43.67, lng: -92.97 };
    expect(await fetchArticlePhoto(place, answer([article]), plainText)).toBeNull();
    const local = {
      ...file,
      imageinfo: [
        {
          ...file.imageinfo[0],
          descriptionurl: 'https://en.wikipedia.org/wiki/File:Austin_skyline.jpg'
        }
      ]
    };
    expect(
      await fetchArticlePhoto(
        { city: 'Austin', state: 'TX' },
        answer([article], [local]),
        plainText
      )
    ).toBeNull();
  });

  it('reports a refused request instead of treating it as no photo', async () => {
    const refused = (async () => new Response(null, { status: 429 })) as typeof fetch;
    await expect(
      fetchArticlePhoto({ city: 'Austin', state: 'TX' }, refused, plainText)
    ).rejects.toThrow('429');
  });
});
