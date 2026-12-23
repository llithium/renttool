<script lang="ts">
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import type { RentPlanPresentation } from '$lib/rentPlanPresentation.svelte';
  import type { SalaryField as SalaryFieldState } from '$lib/salaryField.svelte';
  import type { City } from '$lib/types';
  import {
    COMMUTE_LIMITS,
    type CommuteDestination,
    type CommuteSettings,
    type CommuteTown,
    sortByBalance
  } from '$lib/commute';
  import {
    fetchCommuteTowns,
    rushHourMinutes,
    searchJobAddress,
    type RushHour
  } from '$lib/commuteSearch';
  import { computeBudget } from '$lib/budget';
  import { money } from '$lib/format';
  import { housingRent, rentCeiling } from '$lib/planning';
  import { housingWords, readRent } from '$lib/postcard';
  import { markerPresentation } from '$lib/map/markers';
  import { buildZillowLink, type ListingCommute } from '$lib/searchLinks';
  import { jobTitle, MAX_SAVED_JOBS, type SavedJob } from '$lib/jobs';
  import TopBar from './TopBar.svelte';
  import JobName from './JobName.svelte';
  import SalaryField from './SalaryField.svelte';
  import HousingToggle from './HousingToggle.svelte';
  import CommuteMap, { type CommuteMapTown } from './CommuteMap.svelte';
  import SiteFooter from './SiteFooter.svelte';

  /**
   * Search by commute: put in a job address and see every town within a chosen
   * drive, each with its rent read against the offer's ceiling.
   */
  let {
    presentation,
    salary,
    settings,
    onchange,
    rushHourOn = true,
    ontraffic
  }: {
    presentation: RentPlanPresentation;
    salary: SalaryFieldState;
    settings: CommuteSettings;
    onchange: (settings: CommuteSettings) => void;
    /** Show rush-hour drive times where the area has congestion data. */
    rushHourOn?: boolean;
    ontraffic: (rushHourOn: boolean) => void;
  } = $props();

  const PAGE = 12;
  type Sort = 'drive' | 'rent' | 'balance';

  let job = $derived(settings.destination);
  let maximum = $derived(settings.maximum);
  let query = $state('');
  let suggestions = $state<CommuteDestination[]>([]);
  let searching = $state(false);
  let searchMessage = $state('');
  let routed = $state<CommuteTown[]>([]);
  let searched = $state(0);
  let rushHour = $state<RushHour | null>(null);
  let rush = $derived(rushHourOn ? rushHour : null);
  /** Towns within the limit at the chosen traffic; `minutes` is the time shown, `free` the no-traffic time. */
  let towns = $derived(
    routed
      .map((town) => ({
        ...town,
        free: town.minutes,
        minutes: rushHourMinutes(town.minutes, rush)
      }))
      .filter((town) => town.minutes <= maximum)
  );
  let routing = $state(false);
  let routeError = $state('');
  let retry = $state(0);
  let pendingRents = $state<string[]>([]);
  let sort = $state<Sort>('drive');
  let limit = $state(PAGE);
  let status = $state('');
  let openError = $state('');
  let searchController: AbortController | undefined;

  let housing = $derived(presentation.options.housing);
  /** This search, when it's one of the saved jobs. */
  let savedJob = $derived(presentation.jobAt(job));
  /** The town the job is in: the one with the quickest drive. */
  let jobPlace = $derived(
    routed.length
      ? routed.reduce((best, town) => (town.minutes < best.minutes ? town : best)).label
      : null
  );
  let canSave = $derived(
    job != null && presentation.salary != null && (savedJob != null || !presentation.jobsFull)
  );
  let title = $derived(
    savedJob ? jobTitle(savedJob) : job ? jobTitle({ label: job.label, place: jobPlace }) : ''
  );
  let words = $derived(housingWords(housing));
  let baseCeiling = $derived(
    presentation.salary == null
      ? null
      : rentCeiling(computeBudget(presentation.salary), presentation.options)
  );

  function ceilingFor(city: City | null): number | null {
    if (presentation.salary == null) return null;
    return city
      ? rentCeiling(computeBudget(presentation.salary, city), presentation.options)
      : baseCeiling;
  }

  /** This search as Zillow's commute filter, timed the way the list is. */
  let listingCommute = $derived<ListingCommute | null>(
    job ? { label: job.label, lat: job.lat, lng: job.lng, maximum, rushHour: rush != null } : null
  );

  let rows = $derived(
    towns.map((town) => {
      const known = presentation.cityByName(town.label);
      const rent = known ? housingRent(known, housing) : null;
      const ceiling = ceilingFor(known);
      const reading = readRent(rent, ceiling);
      return {
        town,
        known,
        rent,
        ceiling,
        reading,
        zillow: buildZillowLink(town, ceiling, housing, listingCommute),
        checking: pendingRents.includes(town.label)
      };
    })
  );
  let sorted = $derived(
    sort === 'drive'
      ? rows
      : sort === 'balance'
        ? sortByBalance(rows.map((row) => ({ ...row, minutes: row.town.minutes })))
        : [...rows].sort((a, b) => {
            if (a.rent == null && b.rent == null) return a.town.minutes - b.town.minutes;
            if (a.rent == null) return 1;
            if (b.rent == null) return -1;
            return a.rent - b.rent || a.town.minutes - b.town.minutes;
          })
  );
  let shown = $derived(sorted.slice(0, limit));
  let tally = $derived.by(() => {
    const counts = { within: 0, near: 0, above: 0 };
    for (const row of rows) if (row.reading.fit !== 'unknown') counts[row.reading.fit] += 1;
    return counts;
  });
  let tallyTotal = $derived(tally.within + tally.near + tally.above);
  let scale = $derived(
    Math.max(...rows.map((row) => Math.max(row.rent ?? 0, row.ceiling ?? 0)), 1) * 1.08
  );
  let mapTowns = $derived<CommuteMapTown[]>(
    rows.map((row) => {
      const marker = markerPresentation(
        { name: row.town.label, r1: row.known?.r1 ?? null, r2: row.known?.r2 ?? null },
        row.ceiling,
        null,
        housing,
        row.checking
      );
      return {
        label: row.town.label,
        city: row.town.city,
        lat: row.town.lat,
        lng: row.town.lng,
        minutes: row.town.minutes,
        state: marker.state,
        rentText: marker.rentText,
        status: marker.status
      };
    })
  );

  async function findAddress() {
    const text = query.trim();
    if (text.length < 2) {
      searchMessage = 'Type a street address, a business, or a city and state.';
      return;
    }
    searchController?.abort();
    const controller = new AbortController();
    searchController = controller;
    searching = true;
    searchMessage = '';
    suggestions = [];
    try {
      const found = await searchJobAddress(text, controller.signal);
      if (controller.signal.aborted) return;
      if (found.length === 1) {
        pick(found[0]);
        return;
      }
      suggestions = found;
      searchMessage = found.length
        ? 'Which one is the job?'
        : 'No match. Try the street address with the city and state.';
    } catch (error) {
      if (!controller.signal.aborted)
        searchMessage = error instanceof Error ? error.message : 'Address search is unavailable.';
    } finally {
      if (!controller.signal.aborted) searching = false;
    }
  }

  function pick(destination: CommuteDestination) {
    suggestions = [];
    searchMessage = '';
    query = destination.label;
    limit = PAGE;
    onchange({ destination, maximum });
  }

  function clearJob() {
    searchController?.abort();
    searching = false;
    suggestions = [];
    searchMessage = '';
    query = '';
    onchange({ destination: null, maximum });
  }

  // Show the job in the field when it arrives from a link or the last search.
  $effect(() => {
    const label = job?.label;
    if (label) query = label;
  });

  // Route every candidate town to the job whenever the job or the limit changes.
  $effect(() => {
    const target = job;
    const limitMinutes = maximum;
    void retry;
    routed = [];
    searched = 0;
    rushHour = null;
    routeError = '';
    pendingRents = [];
    if (!target) {
      routing = false;
      return;
    }
    const controller = new AbortController();
    routing = true;
    fetchCommuteTowns(target, limitMinutes, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        routed = result.towns;
        searched = result.searched;
        rushHour = result.rushHour;
        routing = false;
        void checkRents(result.towns, controller.signal);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        routing = false;
        routeError = error instanceof Error ? error.message : 'Driving times are unavailable.';
      });
    return () => controller.abort();
  });

  /** Fill in rents for towns outside the bundled snapshot, a few at a time, quickest first. */
  async function checkRents(list: CommuteTown[], signal: AbortSignal) {
    const missing = list.filter((town) => {
      const known = presentation.cityByName(town.label);
      return !known || (known.r1 == null && known.r2 == null && known.source !== 'apartment-list');
    });
    pendingRents = missing.map((town) => town.label);
    let next = 0;
    async function worker() {
      while (next < missing.length && !signal.aborted) {
        const town = missing[next++];
        try {
          await presentation.checkRent(town, signal);
        } catch {
          /* A town without a rent still shows, marked as having no estimate. */
        }
        if (!signal.aborted) pendingRents = pendingRents.filter((name) => name !== town.label);
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
  }

  async function openTown(label: string) {
    const town = towns.find((item) => item.label === label);
    if (!town) return;
    openError = '';
    const name = await presentation.chooseCity({
      label: town.label,
      city: town.city,
      state: town.state,
      lat: town.lat,
      lng: town.lng
    });
    if (presentation.selectedName !== name || !presentation.activeCity) {
      openError = `Couldn't open ${town.label}. Try another town.`;
      return;
    }
    // The city page then shows the job on its map and times the nearby towns to it.
    if (job) presentation.setCommute({ destination: job, maximum }, name);
    await goto(presentation.buildHref('/city'));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /** Save this search as a job, or bring the saved one up to date. */
  function saveJob(): SavedJob | null {
    if (!job || presentation.salary == null) return null;
    const saved = presentation.saveJob({
      label: job.label,
      place: savedJob?.place ?? jobPlace,
      lat: job.lat,
      lng: job.lng,
      maximum,
      rushHour: rushHourOn,
      salary: presentation.salary
    });
    if (saved && !savedJob) status = `Saved as ${jobTitle(saved)}. Towns you compare go under it.`;
    else if (!saved)
      status = `You've saved ${MAX_SAVED_JOBS} jobs. Remove one on the compare page to save this one.`;
    return saved;
  }

  /** Whether a compared town is filed under this search's job. */
  function inThisJob(name: string): boolean {
    return savedJob != null && presentation.comparisonJob(name)?.id === savedJob.id;
  }

  async function toggleComparison(town: CommuteTown) {
    const known = presentation.cityByName(town.label);
    const compared = known != null && presentation.isComparing(known.name);
    if (compared && (!canSave || inThisJob(known.name))) {
      presentation.removeComparison(known.name);
      status = `${known.name} removed from your comparison.`;
      return;
    }
    status = `Adding ${town.label}…`;
    const suggestion = {
      label: town.label,
      city: town.city,
      state: town.state,
      lat: town.lat,
      lng: town.lng
    };
    // Comparing a town from a job's search files it under that job.
    const target = canSave ? (savedJob ?? saveJob()) : null;
    const result = target
      ? await presentation.addComparisonToJob(suggestion, target.id)
      : await presentation.addComparison(suggestion);
    if (target && (result.status === 'added' || result.status === 'already-compared')) {
      status = `${result.name} added to ${jobTitle(target)}.`;
      return;
    }
    status =
      result.status === 'full'
        ? `Your comparison is full. Remove a city before adding ${result.name ?? town.label}.`
        : result.status === 'already-compared'
          ? `${result.name} is already in your comparison.`
          : result.status === 'not-found'
            ? `Couldn't add ${result.name}.`
            : `${result.name} added to your comparison.`;
  }

  function townHref(town: CommuteTown) {
    const params = new URLSearchParams(presentation.buildHref('/city').split('?')[1]);
    params.set('city', town.label);
    params.set('lat', String(town.lat));
    params.set('lng', String(town.lng));
    return `/city?${params}`;
  }

  function opener(label: string) {
    return (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      void openTown(label);
    };
  }

  onDestroy(() => searchController?.abort());
</script>

<div class="pc-wrap">
  <TopBar homeHref="/">
    {#snippet end()}
      {#if presentation.activeCity}
        <a class="pc-btn pc-btn-quiet" href={presentation.buildHref('/city')}
          >Back to {presentation.activeCity.city}</a
        >
      {/if}
      <a class="pc-btn" href={presentation.buildHref('/compare')}
        >Compare cities{#if presentation.comparisonNames.length}<span class="pc-cm-count"
            >{presentation.comparisonNames.length}</span
          >{/if}</a
      >
    {/snippet}
  </TopBar>

  <article class="pc-card pc-cm" aria-label="Search by commute">
    <div class="pc-cm-back">
      <p class="pc-cm-eyebrow">Search by commute</p>
      <h1 class="pc-cm-title pc-display">Start from the job.</h1>
      <p class="pc-cm-lede">
        Put in where you'd work. You'll see the towns within an easy drive, the rent in each, and
        whether it fits your offer.
      </p>

      <form
        class="pc-cm-address"
        role="search"
        onsubmit={(event) => {
          event.preventDefault();
          void findAddress();
        }}
      >
        <label for="job-address" class="pc-cm-label">Job address</label>
        <div class="pc-cm-line">
          <input
            id="job-address"
            type="search"
            bind:value={query}
            oninput={() => {
              suggestions = [];
              searchMessage = '';
            }}
            placeholder="123 Main St, Denver, CO"
            autocomplete="street-address"
            maxlength="200"
          />
          <button type="submit" class="pc-btn pc-btn-dark" disabled={searching}
            >{searching ? 'Finding…' : 'Find'}</button
          >
        </div>
        <p aria-live="polite" class={searchMessage ? 'pc-cm-note' : 'sr-only'}>{searchMessage}</p>
        {#if suggestions.length}
          <ul class="pc-cm-options" aria-label="Matching addresses">
            {#each suggestions as suggestion (suggestion.label)}
              <li>
                <button type="button" onclick={() => pick(suggestion)}>{suggestion.label}</button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if job}
          <p class="pc-cm-job">
            <span>Driving to <strong>{job.label}</strong></span>
            <button type="button" class="pc-cm-clear" onclick={clearJob}>Clear</button>
          </p>
        {/if}
      </form>

      <div class="pc-cm-drive">
        <span class="pc-cm-label" id="drive-label">Longest drive you'd take</span>
        <div class="pc-seg" role="group" aria-labelledby="drive-label">
          {#each COMMUTE_LIMITS as value (value)}
            <button
              type="button"
              aria-pressed={maximum === value}
              onclick={() => {
                limit = PAGE;
                onchange({ destination: job, maximum: value });
              }}>{value} min</button
            >
          {/each}
        </div>
        {#if job && !routing && !routeError}
          {#if rushHour}
            <div class="pc-seg pc-cm-traffic" role="group" aria-label="Traffic">
              <button type="button" aria-pressed={rushHourOn} onclick={() => ontraffic(true)}
                >Rush hour</button
              >
              <button type="button" aria-pressed={!rushHourOn} onclick={() => ontraffic(false)}
                >No traffic</button
              >
            </div>
            <p class="pc-cm-note">
              {rushHourOn
                ? `Rush hour in the ${rushHour.area} area adds about ${Math.round((rushHour.factor - 1) * 100)}% to a drive.`
                : 'Drive times assume empty roads.'}
            </p>
          {:else}
            <p class="pc-cm-note">
              There's no rush-hour data for this area, so drive times assume light traffic.
            </p>
          {/if}
        {/if}
      </div>

      <div class="pc-cm-offer">
        <SalaryField field={salary} variant="line" label="Salary offer, per year" />
        <HousingToggle
          value={housing}
          onchange={(value) => presentation.setOptions({ ...presentation.options, housing: value })}
        />
      </div>

      {#if job}
        <div class="pc-cm-save" data-testid="save-job">
          {#if savedJob}
            <div class="pc-cm-saved">
              <div class="pc-cm-saved-name">
                <span>Saved as</span>
                <JobName
                  job={savedJob}
                  onrename={(name) => {
                    if (savedJob) presentation.updateJob(savedJob.id, { name });
                  }}
                />
              </div>
              <p>
                Towns you compare from here go under it, and changes to the salary or drive limit
                update it.
              </p>
            </div>
            <a class="pc-btn" href={presentation.buildHref('/compare')}>See it in Compare</a>
          {:else}
            <p>
              {#if presentation.salary == null}
                Add a salary to save this job.
              {:else if presentation.jobsFull}
                You've saved {MAX_SAVED_JOBS} jobs. Remove one on the compare page to save this one.
              {:else}
                Save the address, salary and drive limit, then compare the towns you pick under this
                job.
              {/if}
            </p>
            <button
              type="button"
              class="pc-btn pc-btn-dark"
              disabled={!canSave}
              onclick={() => saveJob()}>Save this job</button
            >
          {/if}
        </div>
      {/if}
    </div>

    <div class="pc-cm-front">
      <CommuteMap {job} towns={mapTowns} onselect={(label) => void openTown(label)} />
      {#if !job}
        <div class="pc-cm-overlay">
          <p class="pc-display">Your towns land here.</p>
          <span>Every town within the drive you pick, coloured by whether rent fits.</span>
        </div>
      {:else if routing}
        <div class="pc-cm-overlay" aria-hidden="true">
          <p class="pc-display">Timing the drives…</p>
        </div>
      {/if}
      {#if job && towns.length}
        <div class="pc-cm-tally" data-testid="commute-tally">
          <p>
            <strong class="pc-display">{towns.length}</strong>
            {towns.length === 1 ? 'town' : 'towns'} within {maximum} min{rush
              ? ' at rush hour'
              : ''}
          </p>
          {#if tallyTotal && presentation.salary != null}
            <div class="pc-cm-bar" aria-hidden="true">
              <i data-fit="within" style:width={`${(tally.within / tallyTotal) * 100}%`}></i>
              <i data-fit="near" style:width={`${(tally.near / tallyTotal) * 100}%`}></i>
              <i data-fit="above" style:width={`${(tally.above / tallyTotal) * 100}%`}></i>
            </div>
            <p class="pc-cm-tally-words">
              {tally.within} fit · {tally.near} tight · {tally.above} over
            </p>
          {:else if presentation.salary == null}
            <p class="pc-cm-tally-words">Add a salary to see which fit.</p>
          {/if}
        </div>
      {/if}
    </div>
  </article>

  {#if job}
    <section class="pc-section" aria-labelledby="commute-heading" aria-busy={routing}>
      <div class="pc-cm-head">
        <div>
          <h2 id="commute-heading" class="pc-h2">
            {#if routing}
              Finding towns within {maximum} minutes
            {:else}
              {towns.length}
              {towns.length === 1 ? 'town' : 'towns'} within a {maximum}-minute drive{rush
                ? ' at rush hour'
                : ''}
            {/if}
          </h2>
          <p class="pc-lede">
            {rush
              ? "Drive times run from each town's center to the job at rush hour."
              : "Drive times run from each town's center to the job, without traffic."}
            {baseCeiling != null
              ? `The dark tick is your ceiling for ${words.short.toLowerCase()} rent.`
              : 'Add a salary to see what fits.'}
            Zillow opens to rentals within the same drive.
            {sort === 'balance'
              ? 'Best balance counts rent and drive time equally, each scaled from the best to the worst town here.'
              : ''}
          </p>
        </div>
        {#if towns.length > 1}
          <div class="pc-seg" role="group" aria-label="Sort towns">
            <button type="button" aria-pressed={sort === 'drive'} onclick={() => (sort = 'drive')}
              >Shortest drive</button
            >
            <button type="button" aria-pressed={sort === 'rent'} onclick={() => (sort = 'rent')}
              >Lowest rent</button
            >
            <button
              type="button"
              aria-pressed={sort === 'balance'}
              title="Rent and drive time count equally"
              onclick={() => (sort = 'balance')}>Best balance</button
            >
          </div>
        {/if}
      </div>

      <p aria-live="polite" class={status || openError ? 'pc-cm-status' : 'sr-only'}>
        {openError || status}
      </p>

      {#if routeError}
        <div class="pc-panel pc-cm-empty">
          <p>{routeError}</p>
          <button type="button" class="pc-btn" onclick={() => (retry += 1)}>Try again</button>
        </div>
      {:else if routing}
        <p class="pc-lede" aria-live="polite">Timing drives from the towns around the job…</p>
      {:else if !towns.length}
        <div class="pc-panel pc-cm-empty">
          <p>
            {routed.length && rush
              ? `None of the towns around the job are within ${maximum} minutes at rush hour.`
              : searched
                ? `None of the ${searched} towns around the job are within ${maximum} minutes by car.`
                : 'There are no towns in our list near this address.'}
            {maximum < 90 ? 'Try a longer drive.' : ''}
          </p>
        </div>
      {:else}
        <ol class="pc-cm-list">
          {#each shown as row (row.town.label)}
            {@const pending = presentation.isComparisonPending(row.town.label)}
            {@const compared = presentation.isComparing(row.town.label)}
            {@const removes = compared && (!canSave || inThisJob(row.town.label))}
            <li class="pc-cm-row" data-fit={row.reading.fit}>
              <div class="pc-cm-town">
                <a href={townHref(row.town)} onclick={opener(row.town.label)}>{row.town.city}</a>
                <span>{row.town.state} · {Math.round(row.town.miles)} mi away</span>
              </div>
              <div class="pc-cm-time">
                <span class="pc-cm-minutes pc-display">{row.town.minutes}<small>min</small></span>
                {#if rush}<span class="pc-cm-free">{row.town.free} min with no traffic</span>{/if}
                <div
                  class="pc-cm-road"
                  role="img"
                  aria-label={`${row.town.minutes} of ${maximum} minutes`}
                >
                  <i style:width={`${Math.max(4, (row.town.minutes / maximum) * 100)}%`}></i>
                </div>
              </div>
              <div class="pc-cm-rent">
                <span class="pc-cm-rent-value">
                  {#if row.rent != null}{money(row.rent)}{:else if row.checking}<span
                      class="pc-cm-muted">Checking…</span
                    >{:else}<span class="pc-cm-muted">No estimate</span>{/if}
                </span>
                {#if row.rent != null}
                  <div
                    class="pc-meter"
                    role="img"
                    aria-label={row.ceiling != null
                      ? `${money(row.rent)} against a ${money(row.ceiling)} ceiling: ${row.reading.shortVerdict}`
                      : `${words.short} ${money(row.rent)}`}
                  >
                    <i style:width={`${Math.min(100, (row.rent / scale) * 100)}%`}></i>
                    {#if row.ceiling != null}<u style:left={`${(row.ceiling / scale) * 100}%`}
                      ></u>{/if}
                  </div>
                  <span class="pc-cm-muted">{row.reading.shortVerdict}</span>
                {/if}
              </div>
              <div class="pc-cm-action">
                <button
                  type="button"
                  class="pc-btn pc-btn-quiet"
                  disabled={pending || (!compared && presentation.comparisonFull)}
                  aria-label={removes
                    ? `Remove ${row.town.label} from comparison`
                    : canSave
                      ? `Add ${row.town.label} to ${title}`
                      : `Compare ${row.town.label}`}
                  onclick={() => toggleComparison(row.town)}
                >
                  {pending
                    ? 'Adding…'
                    : removes
                      ? 'Remove'
                      : !compared && presentation.comparisonFull
                        ? 'Compare full'
                        : canSave
                          ? compared
                            ? `Move to ${title}`
                            : `Add to ${title}`
                          : 'Compare'}
                </button>
                <a class="pc-cm-zillow" href={row.zillow.url} target="_blank" rel="noopener"
                  >{row.zillow.capDescription ? `Zillow, ${row.zillow.capDescription}` : 'Zillow'}
                  <span class="sr-only">rentals in {row.town.label}</span></a
                >
              </div>
            </li>
          {/each}
        </ol>
        {#if sorted.length > limit}
          <div class="pc-cm-more">
            <button type="button" class="pc-btn pc-btn-lg" onclick={() => (limit += PAGE)}
              >Show {Math.min(PAGE, sorted.length - limit)} more towns</button
            >
          </div>
        {/if}
        <p class="pc-cm-foot">
          We timed the drive from the {searched} largest towns around the job. Each town's ceiling uses
          estimated take-home pay there, so state and local taxes count. Drive times: OSRM on OpenStreetMap
          data (© OpenStreetMap contributors).{#if rushHour}
            Rush hour uses the {rushHour.area} area's Commuter Stress Index ({rushHour.factor.toFixed(
              2
            )}) from the
            <a href={rushHour.url} target="_blank" rel="noopener">{rushHour.source}</a>
            ({rushHour.year} data), an average for the area, not live traffic.{/if}
        </p>
      {/if}
    </section>
  {/if}

  <SiteFooter />
</div>

<style>
  .pc-cm-count {
    display: inline-flex;
    min-width: 1.375rem;
    height: 1.375rem;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    background: var(--pink);
    font-size: 0.75rem;
  }
  .pc-cm {
    display: grid;
    grid-template-columns: minmax(0, 46fr) minmax(0, 54fr);
    margin-top: 0.75rem;
    overflow: hidden;
  }
  .pc-cm-back {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.75rem;
    padding: 2rem;
  }
  .pc-cm-eyebrow {
    align-self: flex-start;
    margin: 0;
    padding: 0.375rem 0.75rem;
    border-radius: 999px;
    background: var(--pink-soft);
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .pc-cm-title {
    margin: 0;
    font-size: 3.25rem;
    font-weight: 800;
    line-height: 0.95;
  }
  .pc-cm-lede {
    max-width: 44ch;
    margin: 0 0 0.5rem;
    color: var(--muted);
    font-size: 1.0625rem;
    line-height: 1.5;
  }
  .pc-cm-label {
    display: block;
    color: var(--muted);
    font-size: 0.8125rem;
  }
  .pc-cm-line {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.375rem 0 0.375rem;
    border-bottom: 1.5px solid var(--navy);
  }
  .pc-cm-line:focus-within {
    padding-bottom: calc(0.375rem - 1.5px);
    border-bottom-width: 3px;
  }
  .pc-cm-line input {
    min-width: 0;
    flex: 1;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: var(--navy);
    font-family: var(--font-display);
    font-size: 1.625rem;
    font-weight: 700;
    outline: none;
    appearance: none;
  }
  .pc-cm-line input::placeholder {
    color: #8794a3;
    font-weight: 500;
  }
  .pc-cm-line input::-webkit-search-cancel-button {
    appearance: none;
  }
  .pc-cm-note {
    margin: 0.5rem 0 0;
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-cm-options {
    margin: 0.5rem 0 0;
    padding: 0.375rem;
    border: 1.5px solid var(--navy);
    border-radius: 8px;
    list-style: none;
  }
  .pc-cm-options button {
    width: 100%;
    min-height: 2.75rem;
    padding: 0.5rem 0.75rem;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--navy);
    font-size: 0.9375rem;
    text-align: left;
    cursor: pointer;
  }
  .pc-cm-options button:hover,
  .pc-cm-options button:focus-visible {
    background: var(--pink-soft);
  }
  .pc-cm-job {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
    margin: 0.625rem 0 0;
    font-size: 0.9375rem;
  }
  .pc-cm-save {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
    margin-top: 1.5rem;
    padding: 1rem 1.125rem;
    border-radius: 8px;
    background: var(--pink-soft);
  }
  .pc-cm-saved {
    flex: 1 1 16rem;
  }
  .pc-cm-saved-name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.375rem;
    font-size: 0.9375rem;
  }
  .pc-cm-save p {
    flex: 1 1 16rem;
    margin: 0;
    font-size: 0.9375rem;
    line-height: 1.45;
  }
  .pc-cm-clear {
    flex: none;
    padding: 0.25rem 0;
    border: 0;
    background: none;
    color: var(--navy);
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
  .pc-cm-drive {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }
  .pc-cm-drive .pc-seg {
    align-self: flex-start;
    max-width: 100%;
    overflow-x: auto;
  }
  .pc-cm-traffic {
    align-self: flex-start;
    margin-top: 0.25rem;
  }
  .pc-cm-free {
    margin-top: -0.125rem;
    color: var(--muted);
    font-size: 0.75rem;
    white-space: nowrap;
  }
  .pc-cm-foot a {
    color: inherit;
  }
  .pc-cm-offer {
    display: flex;
    flex-direction: column;
    gap: 0.875rem;
    margin-top: 0.5rem;
  }
  .pc-cm-front {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 34rem;
    padding: 0.75rem;
    background: var(--navy);
  }
  .pc-cm-overlay {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 600;
    width: min(22rem, calc(100% - 3rem));
    padding: 1.25rem 1.5rem;
    border: 1.5px solid var(--navy);
    border-radius: 8px;
    background: #fff;
    text-align: center;
    transform: translate(-50%, -50%);
    pointer-events: none;
  }
  .pc-cm-overlay p {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 800;
  }
  .pc-cm-overlay span {
    display: block;
    margin-top: 0.375rem;
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-cm-tally {
    position: absolute;
    top: 1.5rem;
    right: 1.5rem;
    z-index: 600;
    width: 13.5rem;
    padding: 0.875rem 1rem;
    border-radius: 8px;
    background: #fff;
    box-shadow: var(--elevation-pop);
  }
  .pc-cm-tally p {
    margin: 0;
    font-size: 0.875rem;
  }
  .pc-cm-tally strong {
    font-size: 1.75rem;
    font-weight: 800;
  }
  .pc-cm-bar {
    display: flex;
    height: 12px;
    margin-top: 0.5rem;
    overflow: hidden;
    border: 1.5px solid var(--navy);
    border-radius: 6px;
  }
  .pc-cm-bar i[data-fit='within'] {
    background: var(--pink);
  }
  .pc-cm-bar i[data-fit='near'] {
    background: #fff;
  }
  .pc-cm-bar i[data-fit='above'] {
    background: var(--slate);
  }
  .pc-cm-bar i + i {
    border-left: 1.5px solid var(--navy);
  }
  .pc-cm-tally .pc-cm-tally-words {
    margin-top: 0.375rem;
    color: var(--muted);
    font-size: 0.8125rem;
  }
  .pc-cm-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem;
  }
  .pc-cm-status {
    margin: 1rem 0 0;
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-cm-empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.5rem;
  }
  .pc-cm-empty p {
    margin: 0;
  }
  .pc-cm-list {
    display: grid;
    gap: 0.625rem;
    margin: 1.5rem 0 0;
    padding: 0;
    list-style: none;
  }
  .pc-cm-row {
    display: grid;
    grid-template-columns: minmax(10rem, 1.1fr) minmax(9rem, 1fr) minmax(12rem, 1.4fr) 12.5rem;
    gap: 1.5rem;
    align-items: center;
    padding: 1rem 1.25rem;
    border-left: 6px solid var(--pink);
    border-radius: 8px;
    background: var(--card);
  }
  .pc-cm-row[data-fit='near'] {
    border-left-color: var(--navy);
  }
  .pc-cm-row[data-fit='above'] {
    border-left-color: var(--slate);
  }
  .pc-cm-row[data-fit='unknown'] {
    border-left-color: #dfe4e8;
  }
  .pc-cm-town {
    min-width: 0;
  }
  .pc-cm-town a {
    display: block;
    overflow: hidden;
    color: var(--navy);
    font-family: var(--font-display);
    font-size: 1.375rem;
    font-weight: 700;
    text-decoration: underline;
    text-decoration-color: #c5cdd5;
    text-underline-offset: 4px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-cm-town a:hover {
    text-decoration-color: var(--navy);
  }
  .pc-cm-town span,
  .pc-cm-muted {
    color: var(--muted);
    font-size: 0.8125rem;
  }
  .pc-cm-time {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .pc-cm-minutes {
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
  }
  .pc-cm-minutes small {
    margin-left: 0.25rem;
    color: var(--muted);
    font-family: var(--font-sans);
    font-size: 0.8125rem;
    font-weight: 500;
  }
  /* A strip of road: dashed centre line over the share of the limit used. */
  .pc-cm-road {
    position: relative;
    height: 0.625rem;
    border-radius: 5px;
    background: #edf0f3;
  }
  .pc-cm-road i {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    border-radius: 5px;
    background:
      repeating-linear-gradient(90deg, transparent 0 6px, rgb(255 255 255 / 85%) 6px 11px) center /
        100% 2px no-repeat,
      var(--navy);
  }
  .pc-cm-rent {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .pc-cm-rent-value {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .pc-meter {
    position: relative;
    height: 0.75rem;
    border-radius: 6px;
    background: #edf0f3;
  }
  .pc-meter i {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    border-radius: 6px;
    background: var(--pink);
  }
  [data-fit='near'] .pc-meter i {
    background: #fff;
    box-shadow: inset 0 0 0 3px var(--navy);
  }
  [data-fit='above'] .pc-meter i {
    background: var(--slate);
  }
  [data-fit='unknown'] .pc-meter i {
    background: #c5cdd5;
  }
  .pc-meter u {
    position: absolute;
    top: -5px;
    bottom: -5px;
    width: 3px;
    margin-left: -1.5px;
    border-radius: 2px;
    background: var(--navy);
  }
  .pc-cm-action {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.25rem;
  }
  .pc-cm-zillow {
    padding: 0.25rem 0.875rem;
    color: var(--navy);
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: underline;
    text-decoration-color: #c5cdd5;
    text-underline-offset: 3px;
    white-space: nowrap;
  }
  .pc-cm-zillow:hover {
    text-decoration-color: var(--navy);
  }
  .pc-cm-more {
    display: flex;
    justify-content: center;
    margin-top: 1.5rem;
  }
  .pc-cm-foot {
    margin: 1rem 0 0;
    color: var(--muted);
    font-size: 0.8125rem;
  }
  @media (max-width: 1080px) {
    .pc-cm {
      grid-template-columns: minmax(0, 1fr);
    }
    .pc-cm-front {
      min-height: 28rem;
    }
  }
  @media (max-width: 760px) {
    .pc-cm-row {
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 0.75rem 1rem;
    }
    .pc-cm-rent {
      grid-column: 1 / -1;
    }
    .pc-cm-action {
      grid-column: 1 / -1;
      flex-flow: row wrap;
      align-items: center;
    }
    .pc-cm-time {
      min-width: 7rem;
    }
  }
  @media (max-width: 600px) {
    .pc-cm-back {
      padding: 1.25rem 1rem;
    }
    .pc-cm-title {
      font-size: 2.5rem;
    }
    .pc-cm-line input {
      font-size: 1.25rem;
    }
    .pc-cm-drive .pc-seg button {
      padding: 0 0.625rem;
      font-size: 0.8125rem;
    }
    .pc-cm-front {
      min-height: 22rem;
      padding: 0.5rem;
    }
    .pc-cm-tally {
      top: 1rem;
      right: 1rem;
      width: 11.5rem;
    }
  }
</style>
