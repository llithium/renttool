import { computeBudget } from '$lib/budget';
import type { ComparisonEntry } from '$lib/compare/comparisonSet.svelte';
import { jobTitle, type SavedJob } from '$lib/jobs';
import {
  computeSpendingRoom,
  optionsForExpenses,
  rentCeiling,
  type PlanningOptions
} from '$lib/planning';
import { readRent, type RentReading } from '$lib/postcard';
import { cityPhoto } from '$lib/cityPhoto.svelte';
import type { City, CityImage } from '$lib/types';

/** One city read against one offer, with the same figures the compare page shows. */
export interface OfferReading {
  readonly rent: number | null;
  readonly ceiling: number;
  /** Left each month after taxes, rent, and any costs in the plan. */
  readonly left: number | null;
  readonly reading: RentReading;
}

export function readOffer(
  city: City,
  salary: number,
  options: PlanningOptions,
  entry?: Pick<ComparisonEntry, 'monthlyExpenses' | 'actualTakeHomeMonthly'>
): OfferReading {
  const own = optionsForExpenses(options, entry?.monthlyExpenses);
  const budget = computeBudget(salary, city);
  const room = computeSpendingRoom(budget, city, own, entry?.actualTakeHomeMonthly);
  const ceiling = rentCeiling(budget, own, entry?.actualTakeHomeMonthly);
  return { rent: room.rent, ceiling, left: room.available, reading: readRent(room.rent, ceiling) };
}

export interface SavedTown {
  readonly entry: ComparisonEntry;
  readonly offer: OfferReading;
}

/** A saved job with the towns picked for it, or a saved city on its own. */
export interface SavedPlace {
  readonly id: string;
  readonly job: SavedJob | null;
  readonly title: string;
  readonly salary: number;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly towns: readonly SavedTown[];
  /** The town that leaves the most each month, when any has a rent. */
  readonly best: SavedTown | null;
}

function bestTown(towns: readonly SavedTown[]): SavedTown | null {
  return towns.reduce<SavedTown | null>(
    (best, town) =>
      town.offer.left != null && town.offer.left > (best?.offer.left ?? -Infinity) ? town : best,
    null
  );
}

/** Everything saved, jobs first, each town filed under its job. */
export function savedPlaces(
  jobs: readonly SavedJob[],
  entries: readonly ComparisonEntry[],
  options: PlanningOptions
): SavedPlace[] {
  const read = (entry: ComparisonEntry): SavedTown => ({
    entry,
    offer: readOffer(entry.city, entry.salary, options, entry)
  });
  const ids = new Set(jobs.map((job) => job.id));
  return [
    ...jobs.map((job): SavedPlace => {
      const towns = entries.filter((entry) => entry.jobId === job.id).map(read);
      return {
        id: `job:${job.id}`,
        job,
        title: jobTitle(job),
        salary: job.salary,
        lat: job.lat,
        lng: job.lng,
        towns,
        best: bestTown(towns)
      };
    }),
    ...entries
      .filter((entry) => !entry.jobId || !ids.has(entry.jobId))
      .map((entry): SavedPlace => {
        const town = read(entry);
        return {
          id: `city:${entry.city.name}`,
          job: null,
          title: entry.city.city,
          salary: entry.salary,
          lat: entry.city.lat ?? null,
          lng: entry.city.lng ?? null,
          towns: [town],
          best: bestTown([town])
        };
      })
  ];
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const counted = (count: number, one: string, many: string) =>
  `${NUMBERS[count] ?? count} ${count === 1 ? one : many}`;

/** "Two jobs, one city", naming only what is there. */
export function savedTitle(places: readonly SavedPlace[]): string {
  const jobs = places.filter((place) => place.job).length;
  const cities = places.length - jobs;
  const parts = [
    ...(jobs ? [counted(jobs, 'job', 'jobs')] : []),
    ...(cities ? [counted(cities, 'city', 'cities')] : [])
  ];
  const title = parts.join(', ');
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** The saved town that leaves the most, across every job and city. */
export function bestSaved(places: readonly SavedPlace[]): SavedTown | null {
  return bestTown(places.flatMap((place) => (place.best ? [place.best] : [])));
}

/** Whose photo a saved place's label shows: the city itself, or the town the job is in. */
export function savedPhotoPlace(place: SavedPlace) {
  const city = place.towns[0]?.entry.city;
  if (!place.job) return city ?? null;
  const [name, state] = place.job.place?.split(/,\s*(?=[A-Z]{2}$)/) ?? [];
  return name && state ? { city: name, state, lat: place.job.lat, lng: place.job.lng } : null;
}

export function savedPhoto(place: SavedPlace): CityImage | null {
  const shown = savedPhotoPlace(place);
  return shown && cityPhoto(shown);
}
