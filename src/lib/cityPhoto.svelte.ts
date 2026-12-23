import { SvelteMap } from 'svelte/reactivity';
import { cityIdentity } from './cityIdentity';
import { findCityImage } from './data/city-images';
import type { CityImage } from './types';
import { fetchArticlePhoto } from './wikimediaPhoto';

interface PhotoPlace {
  city: string;
  state: string;
  lat?: number;
  lng?: number;
}

/** Photos found on Wikipedia during this visit, for places outside the checked-in catalog. */
const found = new SvelteMap<string, CityImage>();
const asked = new Set<string>();

const placeKey = (place: PhotoPlace) => cityIdentity(`${place.city}, ${place.state}`);

/** The checked-in photo of a place, or the one found on Wikipedia once it arrives. */
export function cityPhoto(place: PhotoPlace): CityImage | null {
  return findCityImage(place.city, place.state) ?? found.get(placeKey(place)) ?? null;
}

/** Look for a photo in the place's Wikipedia article, once a visit. Call it from an effect. */
export async function requestCityPhoto(place: PhotoPlace): Promise<void> {
  const key = placeKey(place);
  if (found.has(key) || findCityImage(place.city, place.state)) return;
  // A place first seen without its position gets a second look once that is known.
  const request = place.lat == null || place.lng == null ? `${key}?` : key;
  if (asked.has(request)) return;
  asked.add(request);
  try {
    const image = await fetchArticlePhoto(place);
    if (image) found.set(key, image);
  } catch {
    // Offline or refused: the drawn hills stay, and a later visit to the place can try again.
    asked.delete(request);
  }
}
