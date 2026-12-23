import { money } from './format';
import { housingSearchBudget, type HousingChoice } from './planning';

export type SearchProvider = 'apartments' | 'zillow' | 'zumper' | 'hotpads';

export interface SearchLink {
  provider: SearchProvider;
  providerName: string;
  url: string;
  prefiltered: boolean;
  capDescription?: string;
  /** Set when the link also limits listings to a drive to a job. */
  commuteDescription?: string;
}

/** A drive limit to a job, which Zillow can filter listings by. */
export interface ListingCommute {
  /** The job address, shown in Zillow's commute filter. */
  label: string;
  lat: number;
  lng: number;
  /** Longest drive, in minutes. */
  maximum: number;
  /** Time the drive at rush hour rather than off-peak. */
  rushHour: boolean;
}

interface SearchCity {
  city: string;
  state: string;
  lat?: number;
  lng?: number;
  pop?: number | null;
}

/**
 * Zillow's city URLs are looked up by name alone, and small places can land on
 * a namesake (holly-hills-co opens Conroe, Texas). Below this population, search the
 * map around the town's coordinates instead.
 */
const NAME_LOOKUP_MIN_POP = 20_000;
/** Miles from the town's center to each edge of that map. */
const AREA_MILES = 2;

/** The map to search for a town too small to look up by name, else null. */
function searchArea({ lat, lng, pop }: SearchCity) {
  if (lat == null || lng == null || pop == null || pop >= NAME_LOOKUP_MIN_POP) return null;
  const dLat = AREA_MILES / 69;
  const dLng = dLat / Math.cos((lat * Math.PI) / 180);
  const round = (value: number) => Number(value.toFixed(4));
  return {
    west: round(lng - dLng),
    east: round(lng + dLng),
    south: round(lat - dLat),
    north: round(lat + dLat)
  };
}

function urlParts(city: SearchCity) {
  return {
    city: city.city,
    state: city.state.toUpperCase(),
    slug: city.city
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    st: city.state.toLowerCase()
  };
}

/**
 * Zillow's rentals in a city, under the rent target when there is one and
 * within a drive of the job when there's a commute. Small towns open to the map
 * around them.
 */
export function buildZillowLink(
  city: SearchCity,
  rentTarget: number | null,
  housing: HousingChoice = '1br',
  commute: ListingCommute | null = null
): SearchLink {
  const maxRent = rentTarget == null ? null : housingSearchBudget(rentTarget, housing);
  const parts = urlParts(city);
  const beds = housing === '1br' ? 1 : 2;
  const area = searchArea(city);
  const base = area
    ? 'https://www.zillow.com/homes/for_rent/'
    : `https://www.zillow.com/${parts.slug}-${parts.st}/rentals/`;

  // Zillow reads its whole search from this one JSON parameter. The commute
  // fields (comDest, comMax, comTime, commuteLat/Lng) are the ones its own
  // commute filter writes; it takes any minute limit, not just its 15-60 menu.
  const zState =
    maxRent == null && !commute && !area
      ? null
      : {
          usersSearchTerm: `${parts.city}, ${parts.state}`,
          filterState: {
            fr: { value: true },
            fsba: { value: false },
            fsbo: { value: false },
            nc: { value: false },
            cmsn: { value: false },
            auc: { value: false },
            fore: { value: false },
            ...(maxRent == null
              ? {}
              : { beds: { min: beds, max: beds }, mp: { min: null, max: Math.round(maxRent) } }),
            ...(commute
              ? {
                  comDest: { value: commute.label },
                  comMax: { value: commute.maximum },
                  comTime: { value: commute.rushHour ? 'rushHour' : 'offPeak' }
                }
              : {})
          },
          isListVisible: true,
          ...(area ? { isMapVisible: true, mapBounds: area } : {}),
          ...(commute ? { commuteLat: commute.lat, commuteLng: commute.lng } : {})
        };

  return {
    provider: 'zillow',
    providerName: 'Zillow',
    capDescription: maxRent == null ? undefined : `under ${money(maxRent)}`,
    commuteDescription: commute
      ? `${commute.maximum}-minute ${commute.rushHour ? 'rush-hour' : 'off-peak'} drive`
      : undefined,
    url: zState ? `${base}?searchQueryState=${encodeURIComponent(JSON.stringify(zState))}` : base,
    prefiltered: maxRent != null || commute != null
  };
}

/**
 * Build apartment-search links and describe which providers support a rent cap.
 * With no rent target the sites open to the whole city; a commute still
 * narrows Zillow to homes within that drive of the job.
 */
export function buildSearchLinks(
  city: SearchCity,
  rentTarget: number | null,
  housing: HousingChoice = '1br',
  commute: ListingCommute | null = null
): SearchLink[] {
  const maxRent = rentTarget == null ? null : housingSearchBudget(rentTarget, housing);
  const parts = urlParts(city);
  const capped = maxRent == null ? 0 : Math.floor(maxRent / 100) * 100;

  return [
    buildZillowLink(city, rentTarget, housing, commute),
    maxRent != null && capped >= 500
      ? {
          provider: 'apartments',
          providerName: 'Apartments.com',
          capDescription: `under ${money(capped)}`,
          url: `https://www.apartments.com/${parts.slug}-${parts.st}/under-${capped}/`,
          prefiltered: true
        }
      : {
          provider: 'apartments',
          providerName: 'Apartments.com',
          url: `https://www.apartments.com/${parts.slug}-${parts.st}/`,
          prefiltered: false
        },
    {
      provider: 'zumper',
      providerName: 'Zumper',
      url: `https://www.zumper.com/apartments-for-rent/${parts.slug}-${parts.st}`,
      prefiltered: false
    },
    {
      provider: 'hotpads',
      providerName: 'HotPads',
      url: `https://hotpads.com/${parts.slug}-${parts.st}/apartments-for-rent`,
      prefiltered: false
    }
  ];
}
