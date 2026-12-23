/** Fill missing city photos from the exact Wikipedia city article and Commons.
 * Existing photos are kept unless --city="City, ST" or --repair-duplicates is used.
 * No credentials are needed.
 */
import { decodeHTML } from 'entities';
import { COORDS } from '../src/lib/data/coordinates';
import { coordinatesForPlace } from '../src/lib/data/places';
import type { CityImage } from '../src/lib/types';
import {
  articleTitle,
  matchesArticle,
  normalizeCommonsPhoto,
  photoTitles,
  type WikiPage
} from '../src/lib/wikimediaPhoto';
import {
  MANIFEST_PATH,
  RENT_DATA_PATH,
  duplicateCities,
  readJson,
  writeManifest
} from './city-image-manifest';

interface WikiResponse {
  query?: { pages?: WikiPage[] };
  error?: { code?: string; info?: string };
}

const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const USER_AGENT = 'RentToolCityImages/1.0 (https://github.com/llithium/renttool)';

/** Metadata is HTML. Decode after stripping tags and render it only as escaped text. */
const plainText = (html: string) => decodeHTML(html.replace(/<[^>]*>/g, ' '));

function knownCoordinates(name: string) {
  const [city, state] = name.split(/,\s*/);
  return COORDS[name] ?? coordinatesForPlace(city, state);
}

export interface ImportDependencies {
  fetch: typeof fetch;
  readJson: typeof readJson;
  writeManifest: typeof writeManifest;
  sleep: (milliseconds: number) => Promise<void>;
}

async function query(
  endpoint: string,
  params: Record<string, string>,
  deps: ImportDependencies
): Promise<WikiPage[]> {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    maxlag: '5',
    ...params
  }).toString();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await deps.fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20_000)
    });
    if ((response.status === 429 || response.status === 503) && attempt < 2) {
      const seconds = Number(response.headers.get('retry-after')) || 5;
      await deps.sleep(Math.min(30, Math.max(1, seconds)) * 1000);
      continue;
    }
    if (!response.ok)
      throw new Error(
        `Wikimedia request failed (${response.status}). Accepted entries remain saved.`
      );
    const data = (await response.json()) as WikiResponse;
    if (data?.error?.code === 'maxlag' && attempt < 2) {
      await deps.sleep(5_000);
      continue;
    }
    if (
      data?.error ||
      !Array.isArray(data?.query?.pages) ||
      data.query.pages.some((page) => typeof page?.title !== 'string')
    ) {
      throw new Error(`Invalid Wikimedia response: ${data?.error?.info ?? 'missing pages'}`);
    }
    await deps.sleep(250);
    return data.query.pages;
  }
  throw new Error('Wikimedia retry limit reached.');
}

export function parseArgs(args: string[]) {
  const requestedCities: string[] = [];
  for (const arg of args) {
    if (arg.startsWith('--city=') && /^.+,\s*[A-Z]{2}$/.test(arg.slice(7)))
      requestedCities.push(arg.slice(7));
    else if (arg !== '--repair-duplicates') throw new Error(`Unknown or malformed option: ${arg}`);
  }
  return { requestedCities, repairDuplicates: args.includes('--repair-duplicates') };
}

export async function main(
  overrides: Partial<ImportDependencies> = {},
  args = process.argv.slice(2)
): Promise<void> {
  const { requestedCities, repairDuplicates } = parseArgs(args);
  const deps: ImportDependencies = {
    fetch,
    readJson,
    writeManifest,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...overrides
  };
  const rentData = await deps.readJson<{ cities: Record<string, unknown> }>(RENT_DATA_PATH);
  const manifest = await deps.readJson<Record<string, CityImage>>(MANIFEST_PATH);
  const unknown = requestedCities.filter((city) => !(city in rentData.cities));
  if (unknown.length) throw new Error(`Unknown bundled city: ${unknown.join(', ')}`);
  const duplicates = duplicateCities(manifest);
  const targets = requestedCities.length
    ? requestedCities
    : Object.keys(rentData.cities)
        .filter((city) => !manifest[city] || (repairDuplicates && duplicates.has(city)))
        .sort((a, b) => a.localeCompare(b));
  let added = 0;
  for (const name of targets) {
    const pages = await query(
      WIKIPEDIA_API,
      {
        titles: articleTitle(name),
        redirects: '1',
        prop: 'pageimages|coordinates|pageprops|images',
        piprop: 'name',
        pilicense: 'free',
        imlimit: '50'
      },
      deps
    );
    const page = pages.find((page) => matchesArticle(page, name, knownCoordinates(name)));
    const titles = page ? photoTitles(page) : [];
    if (!titles.length) {
      console.warn(`${name}: no matching city article or landscape candidate`);
      continue;
    }
    const files = await query(
      COMMONS_API,
      {
        titles: titles.join('|'),
        prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata',
        iiurlwidth: '1600',
        iiextmetadatalanguage: 'en'
      },
      deps
    );
    // The API sorts pages by ID; retain article order with the lead photo first.
    const image = titles.flatMap((title) => {
      const file = files.find((file) => file.title.replace(/_/g, ' ') === title.replace(/_/g, ' '));
      const image = file ? normalizeCommonsPhoto(file, name, plainText) : null;
      return image &&
        !Object.entries(manifest).some(
          ([otherCity, other]) =>
            otherCity !== name && other.source === image.source && other.id === image.id
        )
        ? [image]
        : [];
    })[0];
    if (!image) {
      console.warn(`${name}: no unique landscape photo with complete license metadata`);
      continue;
    }
    const previous = manifest[name];
    if (previous?.source === image.source && previous.id === image.id && previous.focusY != null) {
      image.focusY = previous.focusY;
    }
    manifest[name] = image;
    await deps.writeManifest(manifest);
    added += 1;
    console.log(`${name}: ${image.title} (${image.licenseName})`);
  }
  const covered = Object.keys(rentData.cities).filter((city) => manifest[city]).length;
  console.log(
    `Saved ${added} photos. Coverage: ${covered}/${Object.keys(rentData.cities).length} bundled cities. ${duplicateCities(manifest).size} entries share a photo; run images:review to inspect.`
  );
}

if (import.meta.main) await main();
