<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import type { RentPlanPresentation } from '$lib/rentPlanPresentation.svelte';
  import type { SalaryField as SalaryFieldState } from '$lib/salaryField.svelte';
  import type { City, CitySuggestion } from '$lib/types';
  import { SEED_CITIES } from '$lib/data/cities';
  import { cityImageSrcset, findCityImage } from '$lib/data/city-images';
  import { computeBudget } from '$lib/budget';
  import { haversineMiles } from '$lib/geo';
  import { money } from '$lib/format';
  import { housingRent, rentCeiling } from '$lib/planning';
  import { jobTitle, writeJobSearch, type SavedJob } from '$lib/jobs';
  import { JobAreas, readJobArea, townInArea } from '$lib/jobArea.svelte';
  import {
    bestSaved,
    readOffer,
    savedPhoto,
    savedPlaces,
    savedTitle,
    type SavedPlace
  } from '$lib/homeSaved';
  import {
    CeilingScene,
    type MapShapes,
    type SceneIsland,
    type ScenePlace
  } from '$lib/ceiling/scene';
  import { mapPoint, placeLabels, type Box } from '$lib/ceiling/geometry';
  import HousingToggle from './HousingToggle.svelte';
  import PlaceSearch from './PlaceSearch.svelte';
  import SalaryField from './SalaryField.svelte';
  import StageCityPanel from './StageCityPanel.svelte';
  import StageJobPanel, { type JobTownRow } from './StageJobPanel.svelte';

  /**
   * The top of the home page: a 3D map where rent is height and your salary is a
   * pane of glass. With nothing saved it shows every city; once there are saved
   * jobs or cities, it shows only those until you ask for the whole country.
   */
  let {
    presentation: plan,
    salary,
    ready,
    top,
    onopen
  }: {
    presentation: RentPlanPresentation;
    salary: SalaryFieldState;
    /** The saved plan has been read, so the right look can be shown. */
    ready: boolean;
    top: Snippet;
    /** Open a city's own page. */
    onopen: (suggestion: CitySuggestion) => void;
  } = $props();

  const EXAMPLE_SALARY = 58_000;
  const [LOWEST, HIGHEST] = [15_000, 400_000];
  const MAX_ROWS = 12;

  let stage: HTMLElement;
  let canvas: HTMLCanvasElement;
  let grip: HTMLButtonElement;
  let panel = $state<HTMLElement>();
  let head = $state<HTMLElement>();
  let labels: Record<string, HTMLButtonElement | null> = {};
  let scene = $state.raw<CeilingScene | null>(null);
  let stageWidth = $state(0);
  let browsing = $state(false);
  let target = $state.raw<CitySuggestion | null>(null);
  let looking = $state(false);
  let openId = $state<string | null>(null);
  let hover = $state<string | null>(null);
  let moved = $state(false);
  let tipAt = $state<{ x: number; y: number } | null>(null);
  let message = $state('');
  let returnTo: HTMLElement | null = null;

  let options = $derived(plan.options);
  let housing = $derived(options.housing);
  let hasCosts = $derived(options.monthlyExpenses + options.monthlySavings > 0);
  let places = $derived(savedPlaces(plan.jobs, plan.comparisonEntries, options));
  let hasSaved = $derived(places.length > 0);
  let saved = $derived(hasSaved && !browsing);
  let best = $derived(bestSaved(places));
  let comparable = $derived(places.flatMap((place) => place.towns).length);

  // ---- The country

  let pay = $derived(plan.salary ?? EXAMPLE_SALARY);
  let payCeiling = $derived(rentCeiling(computeBudget(pay), options));
  let targetCity = $derived(target ? plan.cityByName(target.label) : null);
  let countryPlaces = $derived.by(() => {
    const extra =
      targetCity && !SEED_CITIES.some((city) => city.name === targetCity.name) ? [targetCity] : [];
    return [...SEED_CITIES, ...extra].flatMap((city): ScenePlace[] => {
      if (city.lat == null || city.lng == null) return [];
      const [x, y] = mapPoint(city.lat, city.lng);
      return [
        {
          id: city.name,
          name: city.city,
          x,
          y,
          population: city.citySnapshot?.population ?? city.pop ?? 0,
          rent: housingRent(city, housing),
          ceiling: rentCeiling(computeBudget(pay, city), options),
          offshore: city.state === 'AK' || city.state === 'HI'
        }
      ];
    });
  });
  let priced = $derived(countryPlaces.filter((place) => place.rent != null));
  let under = $derived(priced.filter((place) => place.rent! <= place.ceiling).length);
  let targetOffer = $derived(targetCity ? readOffer(targetCity, pay, options) : null);

  // ---- Saved places

  const areas = new JobAreas(untrack(() => plan));
  // Drives are only timed for jobs that have been opened.
  let openedJobs = $state<string[]>([]);
  $effect(() => {
    const jobs = plan.jobs.filter((job) => openedJobs.includes(job.id));
    untrack(() => areas.sync(jobs));
  });

  let open = $derived(places.find((place) => place.id === openId) ?? null);
  let jobRows = $derived(
    new Map(places.flatMap((place) => (place.job ? [[place.id, rowsFor(place, place.job)]] : [])))
  );
  let islands = $derived(places.flatMap(islandFor));

  /** A job's picked towns, then the towns in reach that leave the most. */
  function rowsFor(place: SavedPlace, job: SavedJob): { rows: JobTownRow[]; total: number } {
    const area = areas.get(job.id);
    const reach = openedJobs.includes(job.id)
      ? readJobArea(job, area.routed, area.rushHour, plan, options)
      : [];
    const picked = place.towns.map(({ entry, offer }): JobTownRow => {
      const { city } = entry;
      return {
        label: city.name,
        city: city.city,
        state: city.state,
        lat: city.lat ?? null,
        lng: city.lng ?? null,
        minutes: townInArea(reach, city.name)?.minutes ?? null,
        rent: offer.rent,
        left: offer.left,
        reading: offer.reading,
        picked: true
      };
    });
    const byLeft = (a: JobTownRow, b: JobTownRow) => (b.left ?? -Infinity) - (a.left ?? -Infinity);
    const others = reach
      .filter((town) => !place.towns.some((saved) => townInArea([town], saved.entry.city.name)))
      .map((town): JobTownRow => {
        const city = plan.cityByName(town.label);
        const left = city ? readOffer(city, job.salary, options).left : null;
        return { ...town, left, picked: false };
      })
      .sort(byLeft);
    return {
      rows: [...picked, ...others.slice(0, Math.max(3, MAX_ROWS - picked.length))].sort(byLeft),
      total: picked.length + others.length
    };
  }

  function islandFor(place: SavedPlace): SceneIsland[] {
    if (place.lat == null || place.lng == null) return [];
    const [x, y] = mapPoint(place.lat, place.lng);
    const ceiling = place.best?.offer.ceiling ?? place.towns[0]?.offer.ceiling;
    const island = {
      id: place.id,
      job: place.job != null,
      x,
      y,
      ceiling: ceiling ?? rentCeiling(computeBudget(place.salary), options)
    };
    if (!place.job) {
      const [{ entry, offer }] = place.towns;
      const label = `${entry.city.city} ${money(offer.rent)}`;
      const town = { id: entry.city.name, label, east: 0, south: 0, rent: offer.rent };
      return [{ ...island, miles: 5, towns: [{ ...town, picked: true }] }];
    }
    const { lat, lng } = place.job;
    const milesPerDegree = haversineMiles(lat, lng, lat + 1, lng);
    const towns = (jobRows.get(place.id)?.rows ?? []).flatMap((row) =>
      row.lat == null || row.lng == null
        ? []
        : [
            {
              id: row.label,
              label: `${row.city} ${money(row.rent)}`,
              east: (row.lng - lng) * milesPerDegree * Math.cos((lat * Math.PI) / 180),
              south: (lat - row.lat) * milesPerDegree,
              rent: row.rent,
              picked: row.picked
            }
          ]
    );
    const farthest = Math.max(4, ...towns.map((town) => Math.hypot(town.east, town.south)));
    return [{ ...island, miles: farthest * 1.08, towns }];
  }

  // ---- The drawing

  onMount(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let live = true;
    const resize = new ResizeObserver(() => {
      stageWidth = stage.clientWidth;
      scene?.measure();
      measureHead();
    });
    void import('$lib/data/us-map.json').then(({ default: map }) => {
      if (!live) return;
      scene = new CeilingScene(
        canvas,
        map as unknown as MapShapes,
        {
          onplace: (id) => openPlace(id),
          onisland: (id) => openSaved(id),
          ontown: (id) => {
            const row = openRows?.rows.find((item) => item.label === id);
            if (row) void toggleTown(row);
          },
          onback: back,
          onhover: (id, x, y) => {
            hover = id;
            tipAt = id ? { x, y } : null;
          },
          onmoved: (value) => (moved = value),
          grip: placeGrip,
          labels: showLabels
        },
        still
      );
      resize.observe(stage);
      void document.fonts?.ready.then(() => scene?.refresh());
    });
    return () => {
      live = false;
      resize.disconnect();
      scene?.destroy();
      areas.stop();
    };
  });

  $effect(() => {
    if (!scene || !ready) return;
    scene.setPlaces(countryPlaces, payCeiling);
    if (!dragging) scene.settle();
  });
  $effect(() => {
    if (!scene || !ready) return;
    scene.setIslands(islands);
  });
  $effect(() => {
    if (!scene || !ready) return;
    measureHead();
    scene.show(saved);
  });
  // A saved place can disappear while it is open, from here or another page.
  $effect(() => {
    if (openId && !open) untrack(back);
  });

  let headBottom = 0;
  function measureHead() {
    if (!head) return;
    headBottom = head.getBoundingClientRect().bottom - stage.getBoundingClientRect().top;
    scene?.setHead(headBottom);
  }

  function placeGrip(x: number, y: number, opacity: number): Box | null {
    if (!grip) return null;
    const hidden = opacity <= 0.01;
    grip.style.opacity = String(opacity);
    grip.style.visibility = hidden ? 'hidden' : 'visible';
    if (hidden) return null;
    const { clientWidth: W, clientHeight: H } = stage;
    const [w, h] = [grip.offsetWidth, grip.offsetHeight];
    const left = Math.max(8, Math.min(W - w - 8, x - w / 2 - (open && W >= 960 ? w * 0.4 : 0)));
    const box: Box = [left, Math.max(72, Math.min(H - h - 24, y - h / 2)), w, h];
    grip.style.transform = `translate(${box[0]}px, ${box[1]}px)`;
    return box;
  }

  const labelSpots = new Map<string, number>();
  function showLabels(spots: Parameters<typeof placeLabels>[0]) {
    const sizes = new Map<string, readonly [number, number]>();
    for (const { id } of spots) {
      const label = labels[id];
      if (label) sizes.set(id, [label.offsetWidth, label.offsetHeight]);
    }
    const bounds = {
      width: stage.clientWidth,
      top: headBottom + 8,
      bottom: stage.clientHeight - 24
    };
    const boxes = placeLabels(spots, sizes, bounds, labelSpots);
    for (const [id, label] of Object.entries(labels)) {
      if (!label) continue;
      const box = boxes.get(id);
      label.style.visibility = box ? 'visible' : 'hidden';
      label.style.opacity = box ? '1' : '0';
      if (box) label.style.transform = `translate(${box[0]}px, ${box[1]}px)`;
    }
    return boxes;
  }

  // ---- Flying to a place and back

  let openRows = $derived(open ? jobRows.get(open.id) : undefined);

  async function landed() {
    message = '';
    hover = null;
    tipAt = null;
    await tick();
    // The map and the card share one screen on a phone, so start at its top.
    if (stage.getBoundingClientRect().top < 0)
      window.scrollTo({ top: window.scrollY + stage.getBoundingClientRect().top });
    panel?.focus({ preventScroll: true });
  }

  function rememberFocus() {
    if (!target && !openId) returnTo = document.activeElement as HTMLElement | null;
  }

  function openPlace(name: string) {
    const city = plan.cityByName(name);
    if (city)
      void flyTo({
        label: city.name,
        city: city.city,
        state: city.state,
        lat: city.lat,
        lng: city.lng
      });
  }

  async function flyTo(suggestion: CitySuggestion) {
    const known = plan.cityByName(suggestion.label);
    const lat = known?.lat ?? suggestion.lat;
    const lng = known?.lng ?? suggestion.lng;
    // Without a position there is nowhere to fly, so go straight to its page.
    if (!scene || lat == null || lng == null) return onopen(suggestion);
    rememberFocus();
    if (hasSaved) browsing = true;
    const controller = new AbortController();
    const place = {
      label: suggestion.label,
      city: suggestion.city,
      state: suggestion.state,
      lat,
      lng,
      pop: null
    };
    const check = plan.checkRent(place, controller.signal);
    target = { ...suggestion, label: known?.name ?? suggestion.label, lat, lng };
    await tick();
    const [x, y] = mapPoint(lat, lng);
    const drawn = countryPlaces.find((item) => item.id === targetCity?.name) ?? {
      id: suggestion.label,
      name: suggestion.city,
      x,
      y,
      population: 0,
      rent: null,
      ceiling: payCeiling,
      offshore: false
    };
    scene.focusPlace(drawn);
    void landed();
    const asked = target;
    looking = true;
    try {
      await check;
    } catch {
      /* The card says there is no estimate. */
    } finally {
      if (target === asked) looking = false;
    }
  }

  function openSaved(id: string) {
    const place = places.find((item) => item.id === id);
    if (!place || !scene) return;
    rememberFocus();
    openId = id;
    if (place.job && !openedJobs.includes(place.job.id)) openedJobs = [...openedJobs, place.job.id];
    scene.focusIsland(id);
    void landed();
  }

  function back() {
    if (!target && !openId) return;
    target = null;
    openId = null;
    hover = null;
    tipAt = null;
    scene?.back();
    const focus = returnTo;
    returnTo = null;
    void tick().then(() => {
      if (focus?.isConnected) focus.focus({ preventScroll: true });
    });
  }

  function seeSaved() {
    back();
    browsing = false;
  }

  function surprise() {
    const pool = priced.filter((place) => {
      const [city, state] = place.id.split(/,\s*/);
      return (
        place.rent! <= place.ceiling && place.id !== targetCity?.name && findCityImage(city, state)
      );
    });
    if (!pool.length) {
      message = `Nothing fits under ${money(payCeiling)} yet. Pull the ceiling up to see what would.`;
      return;
    }
    openPlace(pool[Math.floor(Math.random() * pool.length)].id);
  }

  // ---- Saving

  async function save(suggestion: CitySuggestion) {
    // Save it at the offer on screen, even when that is still the example.
    if (plan.salary == null) salary.set(EXAMPLE_SALARY);
    const result = await plan.addComparison(suggestion);
    if (result.status === 'full') {
      message = `You've saved ${plan.comparisonLimit} cities, the most there's room for. Remove one first.`;
      return;
    }
    if (result.status === 'not-found') {
      message = `Couldn't find ${suggestion.label}. Try another spelling or a nearby city.`;
      return;
    }
    seeSaved();
    message = `${result.name} saved.`;
  }

  async function toggleTown(row: JobTownRow) {
    const job = open?.job;
    if (!job) return;
    message = '';
    if (row.picked) {
      plan.removeComparison(row.label);
      return;
    }
    const { label, city, state } = row;
    const result = await plan.addComparisonToJob(
      { label, city, state, lat: row.lat ?? undefined, lng: row.lng ?? undefined },
      job.id
    );
    if (result.status === 'full')
      message = `You've picked ${plan.comparisonLimit} towns, the most there's room for. Untick one first.`;
  }

  function remove(place: SavedPlace) {
    back();
    if (place.job) plan.removeJob(place.job.id);
    else plan.removeComparison(place.towns[0].entry.city.name);
    message = place.job
      ? `${place.title} removed.${place.towns.length ? ' Its towns stay here as cities.' : ''}`
      : `${place.title} removed.`;
  }

  function jobSearchHref(job: SavedJob): string {
    const search = new URLSearchParams();
    writeJobSearch(search, job);
    return `/commute?${search}`;
  }

  function cityHref(city: City, offer: number | null): string {
    const search = new URLSearchParams(plan.buildHref('/city').split('?')[1]);
    search.set('city', city.name);
    if (offer != null) search.set('salary', String(offer));
    return `/city?${search}`;
  }

  function openPage(city: City) {
    return (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      onopen({
        label: city.name,
        city: city.city,
        state: city.state,
        lat: city.lat,
        lng: city.lng
      });
    };
  }

  // ---- The handle on the glass

  let dragging = $state(false);
  let gripPay = $derived(open ? open.salary : pay);
  let gripCeiling = $derived(
    open ? (islands.find((island) => island.id === open.id)?.ceiling ?? 0) : payCeiling
  );
  let held: { y: number; pay: number; dollars: number } | null = null;
  let wanted: number | null = null;

  function setPay(value: number) {
    const next = Math.max(LOWEST, Math.min(HIGHEST, Math.round(value / 500) * 500));
    if (next === gripPay) return;
    if (!open) salary.set(next);
    else if (open.job) plan.updateJob(open.job.id, { salary: next });
    else plan.setComparisonSalary(open.towns[0].entry.city.name, next);
  }

  function grabGrip(event: PointerEvent) {
    if (!scene || event.button !== 0) return;
    held = { y: event.clientY, pay: gripPay, dollars: scene.dollarsPerPixel() };
    dragging = true;
    grip.setPointerCapture(event.pointerId);
  }

  function dragGrip(event: PointerEvent) {
    if (!held) return;
    const first = wanted == null;
    // The ceiling is 30% of gross monthly pay.
    wanted = held.pay + ((held.y - event.clientY) * held.dollars * 12) / 0.3;
    if (first)
      requestAnimationFrame(() => {
        if (wanted != null) setPay(wanted);
        wanted = null;
      });
  }

  function dropGrip() {
    held = null;
    dragging = false;
  }

  function nudgeGrip(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowUp: 1_000,
      ArrowRight: 1_000,
      ArrowDown: -1_000,
      ArrowLeft: -1_000,
      PageUp: 10_000,
      PageDown: -10_000
    };
    const by = steps[event.key];
    if (!by) return;
    event.preventDefault();
    setPay(gripPay + by);
  }

  // ---- What the pointer is over

  let tip = $derived.by(() => {
    if (!tipAt || !hover) return null;
    if (saved) {
      const row = openRows?.rows.find((item) => item.label === hover);
      return row
        ? {
            name: row.label,
            lines: [
              row.minutes != null ? `${Math.round(row.minutes)} min drive` : '',
              row.reading.shortVerdict
            ]
          }
        : null;
    }
    const city = plan.cityByName(hover);
    if (!city) return null;
    const offer = readOffer(city, pay, options);
    return {
      name: city.name,
      lines: [
        `${money(offer.rent)} rent. ${offer.reading.shortVerdict}`,
        offer.left != null && offer.left >= 0 ? `You'd keep ${money(offer.left)} a month` : ''
      ]
    };
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !event.defaultPrevented && (target || openId)) back();
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet close()}
  <button type="button" class="pc-stage-shut" aria-label="Back to the map" onclick={back}>
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"
      ><path
        d="M3 3l12 12M15 3 3 15"
        stroke="currentColor"
        stroke-width="2.4"
        stroke-linecap="round"
      /></svg
    >
  </button>
{/snippet}

<section
  bind:this={stage}
  class="pc-stage"
  data-look={saved ? 'saved' : 'empty'}
  data-focused={target || open ? 'true' : 'false'}
  data-ready={ready}
  aria-label={saved ? 'Your saved places' : 'Rent map'}
>
  <div
    class="pc-stage-map"
    role="img"
    aria-label={saved
      ? 'Map of your saved places. Each stands as tall as its rent, under a ceiling set by its offer.'
      : 'Map of the United States. Each city stands as tall as its rent, under a ceiling set by your salary.'}
  >
    <canvas bind:this={canvas}></canvas>
  </div>

  <div class="pc-wrap pc-stage-top">{@render top()}</div>

  {#if saved}
    <div class="pc-stage-labels">
      {#each places as place (place.id)}
        {@const photo = savedPhoto(place)}
        <button
          type="button"
          bind:this={labels[place.id]}
          class="pc-stage-label"
          onclick={() => openSaved(place.id)}
        >
          {#if photo}
            <img
              src={photo.url}
              srcset={cityImageSrcset(photo, true)}
              sizes="12rem"
              alt=""
              loading="lazy"
              onerror={(event) => (event.currentTarget as HTMLImageElement).remove()}
            />
          {/if}
          <span>
            <b class="pc-display">{place.title}</b>
            {#if place.best?.offer.left != null}
              {place.job ? `${place.best.entry.city.city} leaves` : 'leaves'}
              {money(place.best.offer.left)}
            {:else if place.job && !place.towns.length}
              Pick towns around it
            {:else}
              No rent estimate yet
            {/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}

  <div class="pc-wrap pc-stage-body">
    {#if saved}
      <div class="pc-stage-mine" bind:this={head} inert={open != null}>
        <h1 class="pc-display">{savedTitle(places)}</h1>
        <p class="pc-stage-lede" data-testid="saved-best">
          {#if best?.offer.left != null}
            {best.entry.city.city} leaves you {comparable > 1 ? 'the most:' : ''}
            <b>{money(best.offer.left)} a month</b> after {hasCosts ? 'rent and costs' : 'rent'}.
          {:else}
            Open a job and tick the towns you like to see what each would leave you.
          {/if}
        </p>
        <div class="pc-stage-tools">
          <PlaceSearch
            id="add-city"
            variant="add"
            label="Add a city"
            placeholder="Any US city"
            {housing}
            enterTakesFirst
            onselect={save}
            pendingName={plan.pendingComparisonNames[0] ?? null}
          />
          <a class="pc-stage-link" href="/commute">Add a job</a>
          <button type="button" class="pc-stage-link" onclick={() => (browsing = true)}
            >See the whole country</button
          >
        </div>
      </div>
    {:else}
      <div class="pc-stage-ask" bind:this={head} inert={target != null}>
        {#if hasSaved}
          <button type="button" class="pc-btn pc-stage-return" onclick={seeSaved}
            >Back to your saved places</button
          >
        {/if}
        <h1 class="pc-display">Find your city. <br />Know your rent.</h1>
        <p class="pc-stage-lede">
          Every tower is a city, as tall as its rent. Pull the glass to what you'd earn.
        </p>
        <div class="pc-stage-fields">
          <SalaryField field={salary} variant="line" label="Salary offer, per year" />
          <PlaceSearch
            variant="line"
            onselect={flyTo}
            pendingName={plan.pendingName}
            {housing}
            enterTakesFirst
            placeholder="Any US city"
          />
        </div>
        <HousingToggle
          value={housing}
          onchange={(value) => plan.setOptions({ ...plan.options, housing: value })}
        />
        <p class="pc-stage-count" data-testid="ceiling-tally">
          <b class="pc-display">{under}</b> of {priced.length} cities
          {plan.salary == null ? `fit on ${money(pay)} a year` : 'under your ceiling'}
        </p>
        <button type="button" class="pc-btn pc-btn-lg pc-stage-go" onclick={surprise}
          >Take me somewhere I can afford</button
        >
        <p class="pc-stage-alt">
          Know where the job is?
          <a href={plan.salary != null ? `/commute?salary=${plan.salary}` : '/commute'}
            >Search by commute instead</a
          >
        </p>
      </div>
    {/if}

    {#if target && targetCity && targetOffer}
      {@const city = targetCity}
      {@const goal = target}
      <div
        class="pc-stage-panel"
        bind:this={panel}
        tabindex="-1"
        role="group"
        aria-label={city.name}
      >
        {@render close()}
        {#key city.name}
          <div class="pc-stage-turn">
            <StageCityPanel {city} offer={targetOffer} {housing} {hasCosts} {looking}>
              {#snippet actions()}
                <a
                  class="pc-btn pc-stage-go"
                  href={cityHref(city, plan.salary)}
                  onclick={openPage(city)}>Open {city.city}</a
                >
                {#if plan.isComparing(city.name)}
                  <button type="button" class="pc-btn" onclick={seeSaved}>See it saved</button>
                {:else}
                  <button
                    type="button"
                    class="pc-btn"
                    disabled={plan.isComparisonPending(city.name)}
                    onclick={() => save(goal)}>Save</button
                  >
                {/if}
                <button type="button" class="pc-btn" onclick={surprise}>Somewhere else</button>
              {/snippet}
            </StageCityPanel>
          </div>
        {/key}
      </div>
    {:else if open}
      {@const place = open}
      <div
        class="pc-stage-panel"
        bind:this={panel}
        tabindex="-1"
        role="group"
        aria-label={place.title}
      >
        {@render close()}
        {#key place.id}
          <div class="pc-stage-turn">
            {#if place.job}
              {@const job = place.job}
              <StageJobPanel
                {job}
                rows={openRows?.rows ?? []}
                total={openRows?.total ?? 0}
                area={areas.get(job.id)}
                {hasCosts}
                {hover}
                searchHref={jobSearchHref(job)}
                compareHref={plan.buildHref('/compare')}
                ontoggle={toggleTown}
                onhover={(label) => {
                  hover = label;
                  tipAt = null;
                  scene?.setHover(label);
                }}
                onretry={() => areas.retry(job)}
                onremove={() => remove(place)}
              />
            {:else}
              {@const { entry, offer } = place.towns[0]}
              <StageCityPanel city={entry.city} {offer} {housing} {hasCosts}>
                {#snippet actions()}
                  <a class="pc-btn pc-stage-go" href={cityHref(entry.city, entry.salary)}
                    >Open {entry.city.city}</a
                  >
                  <button type="button" class="pc-btn" onclick={() => remove(place)}>Remove</button>
                {/snippet}
              </StageCityPanel>
            {/if}
          </div>
        {/key}
      </div>
    {/if}

    <p class={message ? 'pc-stage-msg' : 'sr-only'} role="status">{message}</p>
  </div>

  {#if saved && (open || islands.length < places.length)}
    <nav class="pc-stage-tray" aria-label="Saved places">
      <button type="button" aria-pressed={!open} onclick={back}><b>All saved</b></button>
      {#each places as place (place.id)}
        <button
          type="button"
          aria-pressed={open?.id === place.id}
          disabled={place.lat == null}
          onclick={() => openSaved(place.id)}
        >
          <b>{place.title}</b>
          <small
            >{place.best?.offer.left != null
              ? `${money(place.best.offer.left)} left`
              : money(place.salary)}</small
          >
        </button>
      {/each}
    </nav>
  {/if}

  {#if !target && !open}
    {#if moved}
      <button type="button" class="pc-btn pc-stage-reset" onclick={() => scene?.resetView()}
        >Reset map</button
      >
    {:else}
      <p class="pc-stage-hint">Drag sideways to turn, pinch to zoom.</p>
    {/if}
  {/if}

  <button
    bind:this={grip}
    type="button"
    class="pc-stage-grip"
    data-held={dragging}
    role="slider"
    aria-label={open ? `Offer for ${open.job ? jobTitle(open.job) : open.title}` : 'Rent ceiling'}
    aria-orientation="vertical"
    aria-valuemin={LOWEST}
    aria-valuemax={Math.max(HIGHEST, gripPay)}
    aria-valuenow={gripPay}
    aria-valuetext={`${money(gripCeiling)} a month on ${money(gripPay)} a year`}
    onpointerdown={grabGrip}
    onpointermove={dragGrip}
    onpointerup={dropGrip}
    onpointercancel={dropGrip}
    onkeydown={nudgeGrip}
  >
    <svg width="14" height="26" viewBox="0 0 14 26" aria-hidden="true"
      ><path d="M7 1 12 8H2zM7 25l5-7H2z" fill="currentColor" /></svg
    >
    <span>
      <b>{money(gripCeiling)} ceiling</b>
      <small>on {money(gripPay)} a year</small>
    </span>
  </button>

  {#if tip && tipAt}
    <div
      class="pc-stage-tip"
      aria-hidden="true"
      style:transform={`translate(${Math.max(8, Math.min(stageWidth - 268, tipAt.x + 18))}px, ${tipAt.y + 16}px)`}
    >
      <b>{tip.name}</b>
      {#each tip.lines.filter(Boolean) as line (line)}<span>{line}</span>{/each}
    </div>
  {/if}
</section>

<style>
  .pc-stage {
    /* The controls on the dark map use light ink; anything on white resets it. */
    --navy: #fff;
    --muted: var(--mist);
    --red: #ffb3ba;
    --deep: #17263b;
    position: relative;
    display: flex;
    min-height: max(40rem, calc(100svh - 3.5rem));
    flex-direction: column;
    overflow: hidden;
    background: var(--deep);
    color: #fff;
  }
  .pc-stage :global(:is(.pc-btn, .pc-seg, .pc-search-pop, .pc-brand svg)),
  .pc-stage-panel,
  .pc-stage-label,
  .pc-stage-grip,
  .pc-stage-tip {
    --navy: #17263b;
    --muted: #4d5b6e;
    --red: #a3323c;
  }
  .pc-stage :global(:focus-visible) {
    outline-color: var(--pink);
  }
  .pc-stage-map,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: pan-y;
  }
  .pc-stage-top,
  .pc-stage-body {
    position: relative;
    pointer-events: none;
  }
  .pc-stage-top {
    z-index: 3;
  }
  .pc-stage-top > :global(*) {
    pointer-events: none;
  }
  .pc-stage-top :global(:is(a, button)) {
    pointer-events: auto;
  }
  .pc-stage-body {
    display: flex;
    flex: 1;
    flex-direction: column;
  }

  /* Nothing saved */
  .pc-stage-ask {
    display: flex;
    width: min(25.625rem, 34vw);
    flex-direction: column;
    align-items: flex-start;
    gap: 1.125rem;
    margin: auto 0;
    padding: 0.5rem 0 2rem;
    transition:
      transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1),
      opacity 0.35s;
  }
  .pc-stage-ask > :global(*),
  .pc-stage-mine > :global(*) {
    pointer-events: auto;
  }
  [data-focused='true'] :is(.pc-stage-ask, .pc-stage-mine) {
    opacity: 0;
    transform: translateX(-120%);
  }
  [data-focused='true'] :is(.pc-stage-ask, .pc-stage-mine) > :global(*) {
    pointer-events: none;
  }
  h1 {
    margin: 0;
    font-size: clamp(2.5rem, 4.3vw, 3.875rem);
    font-weight: 800;
    line-height: 0.94;
  }
  .pc-stage-lede {
    margin: 0;
    color: var(--mist);
    font-size: 1.0625rem;
    line-height: 1.45;
  }
  .pc-stage-lede b {
    color: #fff;
  }
  .pc-stage-fields {
    display: grid;
    width: 100%;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
    gap: 1.25rem;
  }
  .pc-stage-fields :global(input::placeholder) {
    color: #9fb0c6;
  }
  .pc-stage-fields :global([data-variant='line'] input),
  .pc-stage-fields :global([data-variant='line'] .pc-salary-input) {
    font-size: 1.625rem;
  }
  .pc-stage-count {
    margin: 0.25rem 0 0;
    line-height: 1.1;
  }
  .pc-stage-count b {
    margin-right: 0.25rem;
    color: var(--pink);
    font-size: 3.5rem;
    font-weight: 800;
    line-height: 0.8;
    font-variant-numeric: tabular-nums;
  }
  .pc-stage :global(.pc-stage-go) {
    border-color: var(--pink);
    background: var(--pink);
  }
  .pc-stage :global(.pc-stage-go:hover) {
    background: #ffc3cd;
  }
  .pc-stage-alt {
    margin: 0;
    color: var(--mist);
    font-size: 0.9375rem;
  }
  .pc-stage-alt a {
    color: #fff;
    font-weight: 600;
    text-decoration-color: var(--pink);
    text-decoration-thickness: 2px;
    text-underline-offset: 4px;
  }

  .pc-stage-ask :global(.pc-seg button[aria-pressed='true']) {
    background: var(--pink);
    color: var(--navy);
  }

  /* Saved jobs and cities */
  .pc-stage-mine {
    max-width: 38rem;
    align-self: flex-start;
    transition:
      transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1),
      opacity 0.35s;
  }
  .pc-stage-mine h1 {
    font-size: clamp(2.5rem, 4.8vw, 4.25rem);
  }
  .pc-stage-mine .pc-stage-lede {
    margin-top: 0.625rem;
  }
  .pc-stage-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 1.25rem;
    margin-top: 0.75rem;
  }
  .pc-stage-tools :global([data-variant='add'] .pc-search-field) {
    width: 16rem;
    height: 2.75rem;
    border: 1.5px solid #8ea2bd;
    border-radius: 999px;
    font-size: 0.9375rem;
  }
  .pc-stage-tools :global(input::placeholder) {
    color: #9fb0c6;
  }
  .pc-stage-link {
    display: inline-flex;
    min-height: 2.75rem;
    align-items: center;
    padding: 0;
    border: 0;
    background: none;
    color: #fff;
    font-size: 0.9375rem;
    font-weight: 600;
    text-decoration: underline;
    text-decoration-color: var(--pink);
    text-decoration-thickness: 2px;
    text-underline-offset: 4px;
    cursor: pointer;
  }
  .pc-stage-labels {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .pc-stage-label {
    position: absolute;
    top: 0;
    left: 0;
    overflow: hidden;
    padding: 0;
    border: 0;
    border-radius: 7px;
    background: #fff;
    box-shadow: 0 8px 22px rgb(5 12 22 / 35%);
    color: var(--navy);
    font-size: 0.875rem;
    line-height: 1.25;
    text-align: left;
    white-space: nowrap;
    visibility: hidden;
    pointer-events: auto;
    cursor: pointer;
    transition: opacity 0.25s;
  }
  .pc-stage-label:hover {
    background: var(--pink);
  }
  .pc-stage-label img {
    display: block;
    /* Fill the label's width without widening it. */
    width: 0;
    min-width: 100%;
    height: 4.625rem;
    object-fit: cover;
  }
  .pc-stage-label span {
    display: block;
    padding: 0.5rem 0.875rem 0.5625rem;
  }
  .pc-stage-label b {
    display: block;
    max-width: 14rem;
    overflow: hidden;
    font-size: 1.1875rem;
    font-weight: 800;
    line-height: 1.15;
    text-overflow: ellipsis;
  }

  /* The card for the place in view */
  .pc-stage-panel {
    position: absolute;
    top: 0;
    right: 3rem;
    z-index: 4;
    width: 22.5rem;
    max-height: calc(100% - 1.5rem);
    overflow-y: auto;
    border-radius: 8px;
    box-shadow: 0 30px 60px -10px rgb(5 12 22 / 60%);
    pointer-events: auto;
    outline: none;
  }
  .pc-stage-turn {
    animation: pc-stage-turn 0.6s cubic-bezier(0.2, 0.9, 0.25, 1);
  }
  @keyframes pc-stage-turn {
    from {
      opacity: 0;
      transform: perspective(1400px) translateX(7.5rem) rotateY(-80deg);
    }
  }
  .pc-stage-shut {
    position: absolute;
    top: 0.625rem;
    right: 0.625rem;
    z-index: 2;
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    place-items: center;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 4px 14px rgb(5 12 22 / 35%);
    color: var(--navy);
    cursor: pointer;
  }
  .pc-stage-shut:focus-visible {
    outline-color: var(--navy);
  }
  .pc-stage-msg {
    position: absolute;
    bottom: 5.5rem;
    left: 3rem;
    max-width: 26rem;
    margin: 0;
    padding: 0.625rem 1rem;
    border-radius: 8px;
    background: #fff;
    color: var(--deep);
    font-size: 0.9375rem;
  }

  .pc-stage-tray {
    position: absolute;
    right: 26.5rem;
    bottom: 1.25rem;
    left: 0;
    z-index: 3;
    display: flex;
    gap: 0.5rem;
    overflow-x: auto;
    justify-content: safe center;
    padding: 0.375rem 3rem;
    scrollbar-width: none;
  }
  .pc-stage-tray button {
    flex: none;
    min-height: 3.25rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 8px;
    background: var(--navy-3);
    color: #fff;
    line-height: 1.25;
    text-align: left;
    cursor: pointer;
  }
  .pc-stage-tray button[aria-pressed='true'] {
    background: var(--pink);
    color: var(--deep);
  }
  .pc-stage-tray :is(b, small) {
    display: block;
  }
  .pc-stage-tray b {
    font-size: 0.9375rem;
  }
  .pc-stage-tray small {
    font-size: 0.8125rem;
  }

  .pc-stage-grip {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 2;
    display: flex;
    height: 3rem;
    align-items: center;
    gap: 0.625rem;
    padding: 0.375rem 1.125rem 0.375rem 0.875rem;
    border: 0;
    border-radius: 1.5rem;
    background: var(--pink);
    box-shadow: 0 8px 24px rgb(5 12 22 / 45%);
    color: var(--navy);
    text-align: left;
    white-space: nowrap;
    visibility: hidden;
    cursor: ns-resize;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .pc-stage-grip[data-held='true'] {
    background: #fff;
  }
  .pc-stage-grip:focus-visible {
    outline-color: #fff;
  }
  .pc-stage-grip :is(b, small) {
    display: block;
    line-height: 1.15;
  }
  .pc-stage-grip small {
    font-size: 0.8125rem;
  }

  .pc-stage-reset,
  .pc-stage-hint {
    position: absolute;
    right: 1.5rem;
    bottom: 1.5rem;
    z-index: 2;
    margin: 0;
  }
  .pc-stage-hint {
    display: none;
    color: var(--mist);
    font-size: 0.875rem;
    pointer-events: none;
  }
  @media (pointer: coarse) {
    .pc-stage-hint {
      display: block;
    }
  }

  .pc-stage-tip {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 5;
    max-width: 16.25rem;
    padding: 0.625rem 0.875rem;
    border-radius: 8px;
    background: #fff;
    box-shadow: 0 14px 34px rgb(5 12 22 / 50%);
    color: var(--navy);
    font-size: 0.875rem;
    pointer-events: none;
  }
  .pc-stage-tip :is(b, span) {
    display: block;
  }
  .pc-stage-tip b {
    font-size: 0.9375rem;
  }

  /* With saved places on this device, hold the empty look back until they load. */
  :global(html[data-saved]) .pc-stage[data-ready='false'] .pc-stage-ask {
    visibility: hidden;
  }

  @media (max-width: 959px) {
    .pc-stage-ask {
      width: 100%;
      gap: 0.75rem;
      /* Room for the map under the words. */
      margin: 0 0 26rem;
      padding: 0;
    }
    .pc-stage-ask h1 br {
      display: none;
    }
    .pc-stage-ask .pc-stage-lede {
      font-size: 0.9375rem;
    }
    .pc-stage-count b {
      font-size: 2.75rem;
    }
    .pc-stage-fields {
      gap: 1rem;
    }
    .pc-stage-mine {
      margin-bottom: 26rem;
    }
    .pc-stage-reset,
    .pc-stage-hint {
      right: auto;
      bottom: 0.75rem;
      left: 50%;
      translate: -50% 0;
      white-space: nowrap;
    }
    .pc-stage-label img {
      display: none;
    }
    /* The card takes the words' place, under the map. */
    [data-focused='true'] :is(.pc-stage-ask, .pc-stage-mine) {
      display: none;
    }
    .pc-stage-panel {
      position: relative;
      right: auto;
      width: 100%;
      max-width: 32rem;
      max-height: none;
      align-self: center;
      margin: calc(55svh - 5.5rem) 0 6rem;
    }
    .pc-stage-tray {
      right: 0;
      bottom: 0.75rem;
      justify-content: flex-start;
      padding: 0.375rem 1rem;
    }
    .pc-stage-msg {
      position: relative;
      bottom: auto;
      left: auto;
      margin-bottom: 1rem;
    }
  }
</style>
