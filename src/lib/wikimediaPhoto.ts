/**
 * Pick a credited city photo from the city's own Wikipedia article. The photo
 * importer uses this ahead of time, and the app uses it for places outside the
 * checked-in catalog.
 */
import { cityIdentity } from './cityIdentity';
import { STATE_NAME } from './data/states';
import { haversineMiles, isValidCoordinates } from './geo';
import type { CityImage } from './types';

export interface WikiPage {
  title: string;
  missing?: boolean;
  pageimage?: string;
  pageprops?: { disambiguation?: string };
  coordinates?: Array<{ lat: number; lon: number; globe: string }>;
  images?: Array<{ title: string }>;
  imagerepository?: string;
  imageinfo?: ImageInfo[];
}

export interface ImageInfo {
  width: number;
  height: number;
  mime: string;
  thumburl?: string;
  url?: string;
  descriptionurl?: string;
  extmetadata?: Record<string, { value?: unknown }>;
}

const NON_PHOTO = /\b(montage|collage|flag|seal|coat of arms|logo|locator|map|maps)\b/i;
const CITY_VIEW =
  /skyline|cityscape|panoram|aerial|downtown|town.?square|main.?street|main st\b|city.?hall|civic.?center|court.?house|waterfront|historic.?district|town.?hall/i;
const UNSUITABLE =
  /interstate|state route|u\.?s\.? route|highway|welcome.?sign|high.?school|middle.?school|centennial.?hs|chevrolet|soldiers|marines|marine division|concert|football|runway|fowler|lithograph|engraving|painting|illustration/i;

function safeUrl(value: unknown, hosts: string[]): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' &&
      hosts.includes(url.hostname) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function articleTitle(name: string): string {
  const [city, state] = name.split(/,\s*/);
  if (!city || !STATE_NAME[state]) throw new Error(`Invalid city: ${name}`);
  if (name === 'Washington, DC') return 'Washington, D.C.';
  return `${city.replace(/^Urban Honolulu$/, 'Honolulu').replace(/ Town$/, '')}, ${STATE_NAME[state]}`;
}

/** Require the correct city/state article, near the city when both positions are known. */
export function matchesArticle(
  page: WikiPage,
  name: string,
  expected?: readonly [latitude: number, longitude: number] | null
): boolean {
  if (page.missing || page.pageprops?.disambiguation !== undefined) return false;
  const requestedTitle = articleTitle(name);
  const normalized = (value: string) =>
    cityIdentity(value)
      .replace(/\b(town|township)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const requestedCity = requestedTitle.split(',')[0];
  // Major-city articles may redirect from "City, State" to just "City".
  // The explicit state-qualified request and coordinates still disambiguate them.
  if (![normalized(requestedTitle), normalized(requestedCity)].includes(normalized(page.title)))
    return false;
  const actual = page.coordinates?.[0];
  if (expected && actual)
    return (
      actual.globe === 'earth' &&
      isValidCoordinates(actual.lat, actual.lon) &&
      haversineMiles(...expected, actual.lat, actual.lon) <= 20
    );
  // Some articles carry no position. Only the full "City, State" title is proof enough then.
  return cityIdentity(page.title) === cityIdentity(requestedTitle);
}

export function photoTitles(page: WikiPage): string[] {
  const lead = page.pageimage ? `File:${page.pageimage}` : '';
  // Article image lists are alphabetical, so choose recognizable city views
  // rather than the first incidental school, road, or event photograph.
  const titles = [
    lead,
    ...(page.images ?? [])
      .map((image) => image.title)
      .filter((title) => CITY_VIEW.test(title.replace(/_/g, ' ')))
  ];
  return [...new Set(titles)]
    .filter(
      (title) =>
        /\.(jpe?g|png|webp)$/i.test(title) &&
        !NON_PHOTO.test(title.replace(/_/g, ' ')) &&
        !UNSUITABLE.test(title.replace(/_/g, ' '))
    )
    .slice(0, 8);
}

/**
 * Check one photo's size, age and license, and credit it. `plainText` turns the
 * HTML that Commons metadata comes in into text; Node and the browser differ there.
 */
export function normalizeCommonsPhoto(
  page: WikiPage,
  name: string,
  plainText: (html: string) => string
): CityImage | null {
  const info = page.imageinfo?.[0];
  if (
    // Commons calls its own files "local"; Wikipedia calls them "shared". Files that live
    // only on Wikipedia, which may not be free to reuse, fail the Commons link check below.
    !['local', 'shared'].includes(page.imagerepository ?? '') ||
    !info ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(info.mime) ||
    !Number.isFinite(info.width) ||
    !Number.isFinite(info.height) ||
    info.width < 1000 ||
    info.height < 400 ||
    info.width / info.height < 1.3 ||
    NON_PHOTO.test(page.title.replace(/_/g, ' ')) ||
    UNSUITABLE.test(page.title.replace(/_/g, ' '))
  )
    return null;

  const metadata = info.extmetadata ?? {};
  const value = (key: string) => {
    const html = metadata[key]?.value;
    return typeof html === 'string' ? plainText(html).replace(/\s+/g, ' ').trim() : '';
  };
  const year = value('DateTimeOriginal').match(/\b(1[6-9]\d{2}|20\d{2})\b/);
  if (year && Number(year[1]) < 1970) return null;
  if (
    /american football|football games|military exercises|military bands/i.test(value('Categories'))
  )
    return null;
  if (
    /deletion request|copyright violation|disputed/i.test(value('Categories')) ||
    value('Restrictions')
  )
    return null;
  const photographerName = value('Attribution') || value('Artist');
  const licenseName = value('LicenseShortName');
  // CC0 files link to the human-readable deed ("/deed.en") rather than the license itself.
  const rawLicense =
    safeUrl(metadata.LicenseUrl?.value, ['creativecommons.org'])?.replace(
      /\/deed\.[a-z-]+$/i,
      '/'
    ) ?? null;
  const licenseUrl =
    rawLicense &&
    /^\/(licenses\/(by|by-sa)\/[\d.]+|publicdomain\/(zero|mark)\/1\.0)\/?$/.test(
      new URL(rawLicense).pathname
    )
      ? rawLicense
      : null;
  // Public-domain files sometimes omit LicenseUrl; use the explicit PD marker only.
  const publicDomain =
    value('Copyrighted').toLowerCase() === 'false' && /public domain|cc0/i.test(licenseName);
  const finalLicenseUrl =
    licenseUrl ??
    (publicDomain
      ? `https://creativecommons.org/publicdomain/${/cc0/i.test(licenseName) ? 'zero' : 'mark'}/1.0/`
      : null);
  const url = safeUrl(info.thumburl, ['upload.wikimedia.org', 'thumb.wikimedia.org']);
  const photoUrl = safeUrl(info.descriptionurl, ['commons.wikimedia.org']);
  const title = value('ObjectName') || page.title.replace(/^File:/, '').replace(/_/g, ' ');
  if (
    !photographerName ||
    photographerName.length > 200 ||
    !licenseName ||
    !finalLicenseUrl ||
    !url ||
    !photoUrl ||
    !title ||
    title.length > 200
  )
    return null;

  return {
    id: page.title,
    url,
    alt: `${name}: ${title}`,
    title,
    photoUrl,
    photographerName,
    photographerUrl: photoUrl,
    source: 'wikimedia',
    sourceUrl: photoUrl,
    licenseName,
    licenseUrl: finalLicenseUrl,
    articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(articleTitle(name).replace(/ /g, '_'))}`,
    width: info.width,
    height: info.height
  };
}

const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php';

/** Read metadata HTML as text. A parsed document runs no scripts and loads nothing. */
function browserPlainText(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}

async function queryWikipedia(
  params: Record<string, string>,
  fetcher: typeof fetch
): Promise<WikiPage[]> {
  const search = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    // Allows a request from another site, and lets the browser keep the answer for a day.
    origin: '*',
    maxage: '86400',
    smaxage: '86400',
    ...params
  });
  const response = await fetcher(`${WIKIPEDIA_API}?${search}`);
  if (!response.ok) throw new Error(`Wikipedia answered ${response.status}`);
  const data = (await response.json()) as { query?: { pages?: WikiPage[] } };
  return data.query?.pages ?? [];
}

/**
 * Find a photo of a place in its own Wikipedia article, from the browser.
 * Resolves null when there is no clear article or no suitable photo in it.
 */
export async function fetchArticlePhoto(
  place: { city: string; state: string; lat?: number; lng?: number },
  fetcher: typeof fetch = fetch,
  plainText: (html: string) => string = browserPlainText
): Promise<CityImage | null> {
  const name = `${place.city}, ${place.state}`;
  if (!STATE_NAME[place.state]) return null;
  const expected =
    place.lat != null && place.lng != null ? ([place.lat, place.lng] as const) : null;
  const pages = await queryWikipedia(
    {
      titles: articleTitle(name),
      redirects: '1',
      prop: 'pageimages|coordinates|pageprops|images',
      piprop: 'name',
      pilicense: 'free',
      imlimit: '100'
    },
    fetcher
  );
  const article = pages.find((page) => matchesArticle(page, name, expected));
  const titles = article ? photoTitles(article) : [];
  if (!titles.length) return null;
  const files = await queryWikipedia(
    {
      titles: titles.join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '1920',
      iiextmetadatalanguage: 'en'
    },
    fetcher
  );
  // The API sorts pages its own way; keep the article's order, lead photo first.
  const spaced = (title: string) => title.replace(/_/g, ' ');
  for (const title of titles) {
    const file = files.find((candidate) => spaced(candidate.title) === spaced(title));
    const image = file ? normalizeCommonsPhoto(file, name, plainText) : null;
    if (image) return image;
  }
  return null;
}
