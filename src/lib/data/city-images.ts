import type { CityImage } from '$lib/types';
import imageData from './city-images.json';
import { cityIdentity } from '$lib/cityIdentity';

export const CITY_IMAGES = imageData as Record<string, CityImage>;

const CITY_IMAGES_BY_KEY = new Map(
  Object.entries(CITY_IMAGES).map(([name, image]) => [cityIdentity(name), image])
);

/** Find the checked-in image for a city without making a network request. */
export function findCityImage(city: string, state: string): CityImage | null {
  return CITY_IMAGES_BY_KEY.get(cityIdentity(`${city}, ${state}`)) ?? null;
}

/** Widths Wikimedia serves; any other thumbnail size is refused. */
const WIKIMEDIA_WIDTHS = [500, 960, 1280, 1920];
/** Wide crops at the manifest's own 1600 x 680 shape. */
const UNSPLASH_WIDTHS = [480, 960, 1600];

/** A Wikimedia photo at another width, from either its original or thumbnail address. */
function wikimediaThumbnail(url: string, width: number): string | null {
  const match = /\/wikipedia\/commons\/(?:thumb\/)?([0-9a-f]\/[0-9a-f]{2})\/([^/?]+)/.exec(url);
  if (!match) return null;
  const [, folder, file] = match;
  return `https://thumb.wikimedia.org/wikipedia/commons/thumb/${folder}/${file}/${width}px-${file}`;
}

/**
 * Smaller versions of a city photo for the browser to choose from. The manifest
 * holds one large file per city, often over 1 MB, which a gallery card shows
 * about 400 pixels wide.
 */
export function cityImageSrcset(image: CityImage, small: boolean): string | undefined {
  const candidates: string[] = [];
  if (image.source === 'unsplash') {
    // The large card crops the wide photo to a tall one, so it needs every pixel of height.
    if (!small) return undefined;
    for (const width of UNSPLASH_WIDTHS) {
      const url = new URL(image.url);
      url.searchParams.set('w', String(width));
      url.searchParams.set('h', String(Math.round((width * 680) / 1600)));
      candidates.push(`${url} ${width}w`);
    }
  } else {
    for (const width of WIKIMEDIA_WIDTHS) {
      // Never ask for more than the original has.
      const url = width < image.width ? wikimediaThumbnail(image.url, width) : null;
      if (url) candidates.push(`${url} ${width}w`);
    }
    if (image.width <= 1920) candidates.push(`${image.url} ${image.width}w`);
  }
  return candidates.length ? candidates.join(', ') : undefined;
}
