<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import type { RentPlanPresentation } from '$lib/rentPlanPresentation.svelte';
  import type { SalaryField as SalaryFieldState } from '$lib/salaryField.svelte';
  import type { City, CitySuggestion } from '$lib/types';
  import { SEED_CITIES } from '$lib/data/cities';
  import { STATE_NAME } from '$lib/data/states';
  import { computeBudget } from '$lib/budget';
  import { haversineMiles } from '$lib/geo';
  import { money } from '$lib/format';
  import { rentCeiling } from '$lib/planning';
  import {
    discoverCities,
    normalizeDiscoveryFilters,
    type DiscoverySort,
    type PopulationFilter
  } from '$lib/cityDiscovery';
  import TopBar from './TopBar.svelte';
  import HomeStage from './HomeStage.svelte';
  import Stamp from './Stamp.svelte';
  import MiniPostcard from './MiniPostcard.svelte';
  import SiteFooter from './SiteFooter.svelte';
  import { requestCityPhoto } from '$lib/cityPhoto.svelte';
  import { savedPhoto, savedPhotoPlace, savedPlaces } from '$lib/homeSaved';

  let {
    presentation,
    salary,
    ready
  }: {
    presentation: RentPlanPresentation;
    salary: SalaryFieldState;
    /** The saved plan has been read. */
    ready: boolean;
  } = $props();

  const PAGE = 6;
  const STORAGE_KEY = 'rentToolDiscovery.v2';
  let limit = $state(PAGE);
  let stateFilter = $state('');
  let size = $state<PopulationFilter>('any');
  let sort = $state<DiscoverySort>('population');
  let loaded = $state(false);
  let message = $state('');
  let openError = $state('');

  const states = [...new Set(SEED_CITIES.map((city) => city.state))].sort((a, b) =>
    (STATE_NAME[a] ?? a).localeCompare(STATE_NAME[b] ?? b)
  );

  onMount(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
      const filters = normalizeDiscoveryFilters(saved);
      stateFilter = filters.state;
      size = filters.population;
      sort = saved?.sort ? filters.sort : 'population';
    } catch {
      /* Defaults are fine without storage. */
    }
    loaded = true;
  });
  $effect(() => {
    const snapshot = JSON.stringify({ state: stateFilter, population: size, sort });
    if (!loaded) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, snapshot);
    } catch {
      /* Browsing works without storage. */
    }
  });

  let housing = $derived(presentation.options.housing);
  let grossCeiling = $derived(
    presentation.salary == null ? null : computeBudget(presentation.salary).maxRent
  );
  let ceilingFor = $derived((city: City) =>
    presentation.salary == null
      ? null
      : rentCeiling(computeBudget(presentation.salary, city), presentation.options)
  );
  // "Nearest" only means something once a city has been opened.
  let near = $derived(presentation.activeCity?.lat != null ? presentation.activeCity : null);
  let order = $derived<DiscoverySort>(sort === 'distance' && !near ? 'population' : sort);
  // The small photos on the saved map have no room for a credit, so it goes in the footer.
  let savedHere = $derived(
    savedPlaces(presentation.jobs, presentation.comparisonEntries, presentation.options)
  );
  let photos = $derived([
    ...new Map(
      savedHere.map(savedPhoto).flatMap((photo) => (photo ? [[photo.id, photo] as const] : []))
    ).values()
  ]);
  $effect(() => {
    for (const saved of savedHere) {
      const place = savedPhotoPlace(saved);
      if (place) void requestCityPhoto(place);
    }
  });
  let gallery = $derived(
    discoverCities({
      maxRent: null,
      housing,
      state: stateFilter,
      population: size,
      sort: order,
      reference: near,
      salary: presentation.salary,
      options: presentation.options
    })
  );
  let shown = $derived(gallery.slice(0, limit));
  function hrefFor(city: City) {
    const params = new URLSearchParams(presentation.buildHref('/city').split('?')[1]);
    params.set('city', city.name);
    if (presentation.salary) params.set('salary', String(presentation.salary));
    return `/city?${params}`;
  }

  function open(city: City) {
    return (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      choose({
        label: city.name,
        city: city.city,
        state: city.state,
        lat: city.lat,
        lng: city.lng
      });
    };
  }

  // Settle the city here, then open its page with the whole plan in the link.
  async function choose(suggestion: CitySuggestion) {
    openError = '';
    const name = await presentation.chooseCity(suggestion);
    if (presentation.selectedName !== name || !presentation.activeCity) {
      openError = `Couldn't open ${suggestion.label}. Try another spelling or a nearby city.`;
      return;
    }
    await goto(presentation.buildHref('/city'));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function toggleCompare(city: City) {
    if (presentation.isComparing(city.name)) {
      presentation.removeComparison(city.name);
      message = `${city.name} removed from your comparison.`;
      return;
    }
    const result = presentation.addComparison(city.name);
    message =
      result.status === 'full'
        ? `Your comparison already has ${presentation.comparisonLimit} cities.`
        : `${city.name} added to your comparison.`;
  }
</script>

<HomeStage {presentation} {salary} {ready} onopen={choose}>
  {#snippet top()}
    <TopBar homeHref="/">
      {#snippet end()}
        {#if presentation.activeCity}
          <a class="pc-btn pc-btn-quiet" href={presentation.buildHref('/city')}
            >Back to {presentation.activeCity.city}</a
          >
        {/if}
        <a class="pc-btn" href={presentation.buildHref('/compare')}
          >Compare cities{#if presentation.comparisonNames.length}<span class="pc-home-count"
              >{presentation.comparisonNames.length}</span
            >{/if}</a
        >
      {/snippet}
    </TopBar>
    <p class={openError ? 'pc-home-error' : 'sr-only'} role="status">{openError}</p>
  {/snippet}
</HomeStage>

<div class="pc-wrap">
  <section class="pc-section" aria-labelledby="gallery-heading">
    <div class="pc-home-head">
      <div>
        <h2 id="gallery-heading" class="pc-h2">
          {#if presentation.salary != null}
            Cities within {money(grossCeiling)}
          {:else}
            Cities to start with
          {/if}
        </h2>
        <p class="pc-lede">
          {order === 'distance'
            ? `Nearest ${near?.city} first. Distance is straight-line.`
            : order === 'population'
              ? 'Largest first.'
              : order === 'rent'
                ? 'Lowest rent first.'
                : 'Most left after rent first.'}
          {presentation.salary == null ? 'Add a salary to keep only what fits.' : ''}
        </p>
      </div>
      <div class="pc-home-filters">
        <label class="pc-home-select"
          ><span>State</span><select bind:value={stateFilter} onchange={() => (limit = PAGE)}
            ><option value="">All states</option>{#each states as code (code)}<option value={code}
                >{STATE_NAME[code] ?? code}</option
              >{/each}</select
          ></label
        >
        <label class="pc-home-select"
          ><span>Size</span><select bind:value={size} onchange={() => (limit = PAGE)}
            ><option value="any">Any size</option><option value="under100k">Under 100k</option
            ><option value="100k-500k">100k to 500k</option><option value="500k+"
              >500k and up</option
            ></select
          ></label
        >
        <label class="pc-home-select"
          ><span>Sort</span><select
            value={order}
            onchange={(event) => {
              sort = event.currentTarget.value as DiscoverySort;
              limit = PAGE;
            }}
            ><option value="population">Largest</option>{#if near}<option value="distance"
                >Nearest {near.city}</option
              >{/if}<option value="rent">Lowest rent</option><option value="spending"
              >Most left after rent</option
            ></select
          ></label
        >
      </div>
    </div>
    <p class={message ? 'pc-home-msg' : 'sr-only'} aria-live="polite">{message}</p>
    {#if shown.length}
      <div class="pc-home-gallery">
        {#each shown as city (city.name)}
          <MiniPostcard
            {city}
            ceiling={ceilingFor(city)}
            {housing}
            miles={order === 'distance' && near?.lng != null && city.lat != null && city.lng != null
              ? haversineMiles(near.lat!, near.lng, city.lat, city.lng)
              : null}
            href={hrefFor(city)}
            onopen={open(city)}
            comparing={presentation.isComparing(city.name)}
            compareFull={presentation.comparisonFull}
            oncompare={() => toggleCompare(city)}
          />
        {/each}
      </div>
      {#if gallery.length > limit}
        <div class="pc-home-more">
          <button type="button" class="pc-btn pc-btn-lg" onclick={() => (limit += PAGE)}
            >Show {Math.min(PAGE, gallery.length - limit)} more</button
          >
        </div>
      {/if}
    {:else}
      <p class="pc-lede">Nothing fits those filters. Try another state or size.</p>
    {/if}
  </section>

  <section class="pc-section" aria-labelledby="key-heading">
    <h2 id="key-heading" class="pc-h2">How to read the stamp</h2>
    <p class="pc-lede">
      The ring fills with how much of your ceiling the rent uses. The stamp's colour gives the
      verdict.
    </p>
    <div class="pc-home-key">
      <div>
        <Stamp size={100} fit="within" share={0.72} description="Rent uses 72% of the ceiling" />
        <div>
          <p class="pc-home-key-title pc-display">Fits</p>
          <p class="pc-home-note">
            Rent is more than 5% under your ceiling, so there's room for everything else.
          </p>
        </div>
      </div>
      <div>
        <Stamp size={100} fit="near" share={0.98} description="Rent uses 98% of the ceiling" />
        <div>
          <p class="pc-home-key-title pc-display">Tight</p>
          <p class="pc-home-note">Rent is within 5% of your ceiling. Doable, with little slack.</p>
        </div>
      </div>
      <div>
        <Stamp size={100} fit="above" share={1.11} description="Rent is 111% of the ceiling" />
        <div>
          <p class="pc-home-key-title pc-display">Over</p>
          <p class="pc-home-note">
            Rent is above your ceiling. Look at the towns nearby, or a shared place.
          </p>
        </div>
      </div>
    </div>
  </section>

  <SiteFooter>
    {#if photos.length}
      Photos on your saved places:
      {#each photos as photo, index (photo.id)}{index ? ', ' : ''}<a
          href={photo.source === 'unsplash' ? photo.sourceUrl : photo.photoUrl}
          target="_blank"
          rel="noopener">{photo.photographerName}</a
        >{photo.source === 'unsplash' ? ' (Unsplash)' : ` (${photo.licenseName})`}{/each}.
    {/if}
  </SiteFooter>
</div>

<style>
  .pc-home-error {
    margin: 0.75rem 0 0;
    color: var(--red);
    font-size: 0.875rem;
  }
  .pc-home-count {
    display: inline-flex;
    min-width: 1.375rem;
    height: 1.375rem;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    background: var(--pink);
    font-size: 0.75rem;
  }
  .pc-home-note {
    margin: 0.375rem 0 0;
    color: var(--muted);
    font-size: 0.875rem;
    line-height: 1.45;
  }
  .pc-home-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
  }
  .pc-home-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.625rem;
  }
  .pc-home-select {
    display: inline-flex;
    height: 2.75rem;
    align-items: center;
    gap: 0.5rem;
    padding: 0 0.875rem 0 1rem;
    border: 1.5px solid var(--navy);
    border-radius: 999px;
    background: #fff;
    font-size: 0.875rem;
  }
  .pc-home-select:focus-within {
    outline: 2px solid var(--navy);
    outline-offset: 2px;
  }
  .pc-home-select span {
    color: var(--muted);
  }
  .pc-home-select select {
    max-width: 12rem;
    border: 0;
    background: transparent;
    color: var(--navy);
    font-weight: 600;
    outline: none;
  }
  .pc-home-msg {
    margin: 1rem 0 0;
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-home-gallery {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.25rem;
    margin-top: 1.75rem;
  }
  .pc-home-more {
    display: flex;
    justify-content: center;
    margin-top: 1.5rem;
  }
  .pc-home-key {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.25rem;
    margin-top: 1.75rem;
  }
  .pc-home-key > div {
    display: grid;
    grid-template-columns: 100px minmax(0, 1fr);
    gap: 1.25rem;
    align-items: center;
    padding: 1.5rem;
    border-radius: 8px;
    background: #fff;
  }
  .pc-home-key-title {
    margin: 0;
    font-size: 1.375rem;
    font-weight: 700;
  }
  @media (max-width: 1080px) {
    .pc-home-gallery {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .pc-home-key {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 680px) {
    .pc-home-gallery {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 600px) {
    .pc-home-key > div {
      padding: 1rem;
    }
  }
</style>
