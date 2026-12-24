<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { ComparisonView, DecisionCriterion } from '$lib/compare/decision';
  import { briefSentence, shortName } from '$lib/compare/brief';
  import {
    driveSentence,
    hourSentence,
    pricesText,
    rankCards,
    type RankedCard,
    type TableCard,
    type TableOrder
  } from '$lib/compare/cardTable';
  import {
    dealHands,
    HAND_COLUMNS,
    handsSentence,
    holdCard,
    placeHands,
    powerSentence,
    rankPower,
    type Hand,
    type PowerRow,
    type TableJob
  } from '$lib/compare/jobHands';
  import { money } from '$lib/format';
  import { MAX_SALARY } from '$lib/salary';
  import { housingWords, readRent } from '$lib/postcard';
  import type { HousingChoice, PlanningOptions } from '$lib/planning';
  import CityPicture from './CityPicture.svelte';
  import FaceOffDialog from './FaceOffDialog.svelte';
  import Stamp from './Stamp.svelte';

  /**
   * Every city as a postcard, either in the hand of the saved job it was picked
   * for, or standing on a bar and ranked by one figure. Dropping a card on
   * another, or picking two, sets that pair side by side, and a job dropped on
   * another job does the same for their best towns. It fills the first screen of
   * the page, with the top bar and the city search inside it. The best card is pink, as is
   * its job and its bar.
   */
  let {
    title,
    bar,
    add,
    cards,
    jobs,
    analysis,
    criterion = $bindable(),
    housing,
    options,
    hrefFor,
    onsalary
  }: {
    title: string;
    bar: Snippet;
    /** The city search, and what to say when there's nothing here. */
    add: Snippet;
    cards: readonly TableCard[];
    jobs: readonly TableJob[];
    analysis: ComparisonView;
    criterion: DecisionCriterion;
    housing: HousingChoice;
    options: PlanningOptions;
    hrefFor: (name: string) => string;
    onsalary: (jobId: string, salary: number) => void;
  } = $props();

  type Tab = TableOrder | 'job';
  // Jobs come first when there are any, until another tab is chosen.
  let chosen = $state<Tab>('job');
  let hasDrives = $derived(cards.some((card) => card.driveMinutes != null));
  // Towns around one job share its prices, so here each job stands as one, by its average.
  let power = $derived(rankPower(cards, jobs));
  let hasPrices = $derived(
    power.filter((row) => row.value != null).length > 1 &&
      (jobs.length > 0 || new Set(power.flatMap((row) => row.prices ?? [])).size > 1)
  );
  let tab = $derived<Tab>(
    chosen === 'job' && jobs.length
      ? 'job'
      : (chosen === 'drive' || chosen === 'hour') && hasDrives
        ? chosen
        : chosen === 'power' && hasPrices
          ? 'power'
          : criterion
  );
  let order = $derived<TableOrder>(tab === 'job' ? 'afterRent' : tab);
  let ranked = $derived(rankCards(cards, order));
  let tabs = $derived<{ key: Tab; label: string }[]>([
    ...(jobs.length ? [{ key: 'job' as const, label: 'By job' }] : []),
    { key: 'afterRent', label: 'Money left' },
    ...(hasPrices ? [{ key: 'power' as const, label: 'Buying power' }] : []),
    { key: 'rent', label: 'Rent' },
    ...(hasDrives
      ? [
          { key: 'drive' as const, label: 'Drive' },
          { key: 'hour' as const, label: 'Per hour' }
        ]
      : [])
  ]);

  function choose(next: Tab) {
    chosen = next;
    if (next !== 'job' && next !== 'drive' && next !== 'hour' && next !== 'power') criterion = next;
  }

  const jobKey = (id: string) => `job:${id}`;

  // One list for both looks, so a card glides from its hand to its bar and back.
  interface Item {
    key: string;
    lead: Hand | null;
    card: RankedCard | null;
    /** A job standing on one bar with all its towns. */
    pool?: PowerRow;
    place: string;
  }
  let width = $state(1100);
  let height = $state(480);
  let hands = $derived(tab === 'job' ? dealHands(cards, jobs) : []);
  let items = $derived.by((): Item[] => {
    if (tab === 'power')
      return power.map((row) => {
        const { job, share, leads } = row;
        const [card] = row.cards;
        return job
          ? { key: jobKey(job.id), lead: null, card: null, pool: row, place: '' }
          : { key: card.name, lead: null, card: { ...card, share, leads }, place: '' };
      });
    if (tab !== 'job')
      return ranked.map((card) => ({ key: card.name, lead: null, card, place: '' }));
    const places = placeHands(
      hands.map((hand) => hand.cards.length),
      Math.floor(width / 125)
    );
    return hands.flatMap((hand, index) => {
      const { row, start, end } = places[index];
      const at = `--column: ${start} / ${end}; --row: ${row * 2 + 1};`;
      return [
        { key: `job:${hand.job?.id ?? ''}`, lead: hand, card: null, place: at },
        ...hand.cards.map((card, position) => {
          const size = hand.cards.length;
          const { off, tilt, dip } = holdCard(position, size);
          const held = `--gaps: ${Math.max(1, size - 1)}; --off: ${off}; --tilt: ${tilt}deg; --dip: ${dip}px;`;
          return { key: card.name, lead: null, card, place: `${at} ${held}` };
        })
      ];
    });
  });

  /** Moves without stretching: a card's bar changes height on its own. */
  function glide(_node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
    const x = from.left - to.left;
    const y = from.top - to.top;
    return {
      duration: prefersReducedMotion.current ? 0 : 520,
      easing: cubicOut,
      css: (_t: number, u: number) => `transform: translate(${x * u}px, ${y * u}px)`
    };
  }

  let words = $derived(housingWords(housing));
  const reading = (card: RankedCard) =>
    readRent(card.view.rent.amount, card.view.rentBudget.amount);
  const left = (card: RankedCard) => card.view.metrics.after.number;
  // On its own bar a card needn't repeat the bar's figure.
  const beside = (card: RankedCard) => {
    if (left(card) == null) return 'No rent estimate';
    return tab === 'afterRent'
      ? `${money(card.view.metrics.selectedRent.number)} rent`
      : `${money(left(card))} left`;
  };

  let sentence = $derived(
    tab === 'job'
      ? handsSentence(hands)
      : tab === 'drive'
        ? driveSentence(ranked)
        : tab === 'hour'
          ? hourSentence(ranked)
          : tab === 'power'
            ? powerSentence(power)
            : briefSentence(analysis, tab)
  );
  // The answer is set large with its figure picked out, and how far ahead it is goes under it.
  let answer = $derived.by(() => {
    const [, main, rest] =
      /^(.*), ((?:\$[\d,.]+|\d+ min) (?:more|less) than .*)$/.exec(sentence) ?? [];
    const [, before, figure, after] =
      /^(.*?)(\$\d[\d,]*(?:\.\d\d)?|\d+ min)(.*)$/.exec(main ?? sentence) ?? [];
    return figure ? { before, figure, after, rest } : { before: sentence };
  });

  const STEP = 1_000;
  const stepped = (salary: number, by: number) => Math.min(MAX_SALARY, Math.max(STEP, salary + by));

  const UNITS: Record<TableOrder, string> = {
    afterRent: 'left a month',
    rent: 'a month',
    takeHome: 'a month',
    drive: '',
    hour: 'an hour',
    power: 'a month at average US prices'
  };
  const unit = $derived(UNITS[order]);
  const pricesLine = (index: number) => {
    const text = pricesText(index);
    return text === 'US average' ? 'average US prices' : `prices ${text}`;
  };
  const averaged = ({ cards: [town, ...more] }: PowerRow) =>
    more.length ? `average of ${more.length + 1} towns` : `in ${shortName(town.name)}`;
  const under = (card: RankedCard) => {
    if ((tab === 'job' || tab === 'hour') && card.job)
      return card.driveMinutes == null ? '' : `${card.driveMinutes} min drive`;
    const prices = card.view.metrics.prices.number;
    if (tab === 'power' && prices != null) return pricesLine(prices);
    return card.job?.title ?? `on ${money(card.view.salary)}`;
  };
  const spoken = (card: RankedCard) =>
    [card.name, card.value == null ? card.label : `${card.label} ${unit}`.trim(), under(card)]
      .filter(Boolean)
      .join(', ');

  const spokenPool = (row: PowerRow) =>
    [row.name, row.value == null ? row.label : `${row.label} ${unit}`, averaged(row)].join(', ');

  // Picking two cards, which works the same by mouse, touch and keyboard.
  let pickedKey = $state<string | null>(null);
  let picked = $derived(
    items.find(({ key, card, pool }) => key === pickedKey && (card || pool)) ?? null
  );
  let facing = $state<[string, string] | null>(null);
  let pair = $derived.by((): [TableCard, TableCard] | null => {
    if (!facing) return null;
    const [first, second] = ranked.filter((card) => facing!.includes(card.name));
    return first && second ? [first, second] : null;
  });

  function pick(key: string) {
    if (!picked) pickedKey = key;
    else if (picked.key === key) pickedKey = null;
    else face(picked.key, key);
  }

  /** The city that stands for a card, or for a job: its best town. */
  function cityFor(key: string): string | undefined {
    const job = [...hands, ...power].find((group) => group.job && jobKey(group.job.id) === key);
    return job ? job.cards[0]?.name : key;
  }

  function face(a: string, b: string) {
    pickedKey = null;
    const [first, second] = [cityFor(a), cityFor(b)];
    if (first && second) facing = [first, second];
  }

  // Dragging a card onto another, or a job with its whole hand. Only where cards stand
  // in columns: in the phone list the finger is scrolling.
  interface Spot {
    key: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
  }
  let list: HTMLOListElement;
  let drag = $state<{ key: string; x: number; y: number; tilt: number } | null>(null);
  let target = $state<string | null>(null);
  let press: {
    id: number;
    key: string;
    x: number;
    y: number;
    lastX: number;
    centre: number;
    spots: Spot[];
  } | null = null;
  let justDragged = false;

  const follows = (card: RankedCard) =>
    tab === 'job' && card.job != null && drag?.key === jobKey(card.job.id);

  /** Where the dragged thing can land: other cards for a card, other hands for a job. */
  function findSpots(forJob: boolean): Spot[] {
    const floor = list.getBoundingClientRect();
    return Array.from(
      list.querySelectorAll<HTMLElement>(
        forJob ? "li[data-lead='cards'][data-key]" : 'li[data-card]'
      ),
      (item) => {
        const { left, right, top, bottom } = item.getBoundingClientRect();
        const key = item.dataset.key!;
        if (forJob) {
          const hand = item.nextElementSibling!.getBoundingClientRect();
          return { key, left, right, top, bottom: hand.bottom };
        }
        // Bars differ in height, so there the whole column counts.
        return tab === 'job'
          ? { key, left, right, top, bottom }
          : { key, left, right, top: floor.top - 40, bottom: floor.bottom + 40 };
      }
    );
  }

  function pressed(event: PointerEvent, key: string, forJob = false) {
    justDragged = false;
    if (event.button !== 0 || !matchMedia('(min-width: 761px)').matches) return;
    if (forJob && (event.target as Element).closest('button')) return;
    const own = (event.currentTarget as HTMLElement).closest('li')!.getBoundingClientRect();
    press = {
      id: event.pointerId,
      key,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      centre: (own.left + own.right) / 2,
      spots: findSpots(forJob).filter((spot) => spot.key !== key)
    };
  }

  function moved(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    const x = event.clientX - press.x;
    const y = event.clientY - press.y;
    if (!drag) {
      if (Math.hypot(x, y) < 7) return;
      (event.currentTarget as HTMLElement).setPointerCapture(press.id);
      pickedKey = null;
    }
    const speed = event.clientX - press.lastX;
    press.lastX = event.clientX;
    const tilt = Math.max(-12, Math.min(12, (drag?.tilt ?? 0) * 0.8 + speed * 0.5));
    drag = { key: press.key, x, y, tilt };
    const at = press.centre + x;
    target =
      press.spots.find(
        (spot) =>
          at > spot.left &&
          at < spot.right &&
          event.clientY > spot.top &&
          event.clientY < spot.bottom
      )?.key ?? null;
  }

  function released(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    if (drag) {
      justDragged = true;
      if (event.type === 'pointerup' && target) face(target, drag.key);
    }
    press = null;
    drag = null;
    target = null;
  }

  /** Whether a click only ends a drag. Browsers don't all send one, and a key press never is. */
  function endsDrag(event: MouseEvent): boolean {
    const ends = justDragged && event.detail > 0;
    justDragged = false;
    return ends;
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !facing) pickedKey = null;
  }}
/>

<section class="pc-table" aria-labelledby="compare-heading">
  <div class="pc-table-top">{@render bar()}</div>
  <div class="pc-table-head">
    <h1 id="compare-heading" class="pc-display" data-small={cards.length > 1}>{title}</h1>
    <div class="pc-table-tools">
      {#if cards.length > 1}
        <div class="pc-table-tabs" role="group" aria-label="Arrange the cards">
          {#each tabs as option (option.key)}
            <button
              type="button"
              aria-pressed={tab === option.key}
              onclick={() => choose(option.key)}>{option.label}</button
            >
          {/each}
        </div>
      {/if}
      <div class="pc-table-add">{@render add()}</div>
    </div>
    {#if cards.length > 1}
      <p class="pc-table-brief" data-testid="decision-brief" aria-live="polite">
        <span class="pc-table-answer pc-display"
          >{answer.before}{#if answer.figure}<strong>{answer.figure}</strong
            >{answer.after}{/if}</span
        >{#if answer.rest}<span class="sr-only">,</span>
          <span class="pc-table-rest">{answer.rest}</span>{/if}{#if tab === 'hour'}
          <span class="pc-table-rest"
            >That's your money left, spread over a 40-hour week plus the drive there and back.</span
          >
        {:else if tab === 'power'}
          <span class="pc-table-rest"
            >That's your money left after rent, adjusted for what everything else costs there.
            {#if power.some((row) => row.job && row.cards.length > 1)}Each job averages its towns.{/if}</span
          >
        {/if}
      </p>
    {/if}
  </div>

  <ol
    bind:this={list}
    bind:clientWidth={width}
    bind:clientHeight={height}
    data-tab={tab === 'job' ? 'job' : 'ranked'}
    style:--columns={HAND_COLUMNS}
    style:--count={items.length}
    style:--wide={`${width}px`}
    style:--tall={`${height}px`}
  >
    {#each items as { key, lead, card, pool, place }, index (key)}
      <li
        animate:glide
        style={place}
        style:--share={(card ?? pool)?.share}
        style:--turn={index}
        data-key={lead && !lead.job ? undefined : key}
        data-card={(card ?? pool)?.name}
        data-lead={lead ? (lead.cards.length ? 'cards' : 'empty') : undefined}
        data-dragging={drag?.key === key ? 'true' : undefined}
        data-following={card && follows(card) ? 'true' : undefined}
        data-target={target === key ? 'true' : undefined}
        data-leads={(card ?? pool)?.leads || lead?.cards.some((held) => held.leads)
          ? 'true'
          : undefined}
        data-unknown={(card ?? pool)?.value === null ? 'true' : undefined}
        data-testid={lead ? 'table-lead' : 'table-card'}
      >
        {#if lead?.job}
          {@const job = lead.job}
          <!-- Dragging is a shortcut: picking a town from each hand compares them too. -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="pc-table-job"
            style:translate={drag?.key === key ? `${drag.x}px ${drag.y}px` : undefined}
            style:rotate={drag?.key === key ? `${drag.tilt * 0.5}deg` : undefined}
            onpointerdown={(event) => pressed(event, key, true)}
            onpointermove={moved}
            onpointerup={released}
            onpointercancel={released}
          >
            <h2 class="pc-display">
              <!-- The link covers the card, under the salary buttons. -->
              <a
                href={job.searchHref}
                draggable="false"
                aria-label={`${job.title}: pick towns`}
                onclick={(event) => {
                  if (endsDrag(event)) event.preventDefault();
                }}>{job.title}</a
              >
            </h2>
            <p>{job.address}</p>
            <div class="pc-table-step" role="group" aria-label={`Salary for ${job.title}`}>
              <button
                type="button"
                aria-label={`Lower ${job.title} by $1,000`}
                disabled={job.salary <= STEP}
                onclick={() => onsalary(job.id, stepped(job.salary, -STEP))}>&minus;</button
              >
              <strong class="pc-display" aria-live="polite">{money(job.salary)}</strong>
              <button
                type="button"
                aria-label={`Raise ${job.title} by $1,000`}
                disabled={job.salary >= MAX_SALARY}
                onclick={() => onsalary(job.id, stepped(job.salary, STEP))}>+</button
              >
            </div>
          </div>
          {#if !lead.cards.length}
            <a class="pc-table-empty" href={job.searchHref}>Pick towns for this job</a>
          {/if}
        {:else if lead}
          <h2 class="pc-table-loose pc-display">Other cities</h2>
        {:else if card || pool}
          <button
            type="button"
            class="pc-table-pick"
            aria-label={`Compare ${card ? spoken(card) : pool ? spokenPool(pool) : ''}`}
            aria-pressed={picked?.key === key}
            onpointerdown={(event) => pressed(event, key)}
            onpointermove={moved}
            onpointerup={released}
            onpointercancel={released}
            onclick={(event) => {
              if (!endsDrag(event)) pick(key);
            }}
          >
            <span
              class="pc-table-card"
              style:translate={drag && (drag.key === key || (card && follows(card)))
                ? `${drag.x}px ${drag.y}px`
                : undefined}
              style:rotate={drag?.key === key ? `${drag.tilt}deg` : undefined}
            >
              <span class="pc-table-photo"
                >{#each card ? [card] : pool ? pool.cards.slice(0, 3) : [] as town (town.name)}<span
                    ><CityPicture city={town.input.city} sizes="16rem" /></span
                  >{/each}</span
              >
              {#if card}<span class="pc-table-stamp"
                  ><Stamp
                    size={64}
                    fit={reading(card).fit}
                    share={reading(card).share}
                    description={`${words.rent} uses ${reading(card).percentLabel} of the ceiling`}
                  /></span
                >{/if}
              <span class="pc-table-name pc-display"
                >{card ? shortName(card.name) : pool?.name}</span
              >
              {#if card && tab === 'job'}
                <span class="pc-table-figure pc-display"
                  >{#if left(card) == null}<small>No rent estimate</small>{:else}{money(
                      left(card)
                    )}<small>left</small>{/if}</span
                >
                <span class="pc-table-beside">{under(card)}</span>
              {:else}
                <span class="pc-table-beside"
                  >{card ? beside(card) : pool ? averaged(pool) : ''}</span
                >
              {/if}
            </span>
            <span class="pc-table-bar"></span>
            <span class="pc-table-words">
              <span class="pc-table-value pc-display"
                >{(card ?? pool)?.label}{#if tab === 'job' && card?.value != null}<small>left</small
                  >{/if}</span
              >
              <span class="pc-table-under"
                >{card ? under(card) : pool?.prices != null ? pricesLine(pool.prices) : ''}</span
              >
            </span>
          </button>
        {/if}
      </li>
    {/each}
  </ol>

  {#if !items.length}
    <div class="pc-table-blank" aria-hidden="true"><i></i><i></i><i></i></div>
  {/if}
  {#if cards.length > 1}
    <p class="pc-table-hint" aria-live="polite">
      {#if picked}
        {picked.pool?.name ?? shortName(picked.key)} is picked. Now pick the one to put beside it.
      {:else}
        <span class="pc-table-hint-drag"
          >{hands.filter((hand) => hand.job && hand.cards.length).length > 1
            ? 'Drop one card or job on another, or pick two cards,'
            : 'Drop one card on another, or pick two,'}</span
        ><span class="pc-table-hint-tap">Tap two</span> to see them side by side.
        {#if items.some(({ pool }) => pool)}Jobs use their best town.{/if}
      {/if}
    </p>
  {/if}
</section>

{#if pair}
  <FaceOffDialog {pair} {options} {housing} {hrefFor} onclose={() => (facing = null)} />
{/if}

<style>
  .pc-table {
    position: relative;
    display: flex;
    min-height: max(42rem, calc(100svh - 3.5rem));
    flex-direction: column;
    overflow: hidden;
    padding: 0 max(3rem, calc((100% - 96rem) / 2)) 1.25rem;
    background: var(--navy);
    color: #fff;
  }
  /* The bar and the search use light ink here, and what is on white keeps its own. */
  .pc-table-top,
  .pc-table-add {
    --navy: #fff;
    --muted: var(--mist);
  }
  .pc-table-top :global(:is(.pc-btn, .pc-seg, .pc-brand svg)),
  .pc-table-add :global(.pc-search-pop) {
    --navy: #17263b;
    --muted: #4d5b6e;
  }
  .pc-table-top :global(.pc-seg button[aria-pressed='true']) {
    background: var(--navy-3);
  }
  .pc-table-add :global(input::placeholder) {
    color: #9fb0c6;
  }
  .pc-table :global(:focus-visible) {
    outline: 3px solid #fff;
    outline-offset: 3px;
  }
  .pc-table-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem 2rem;
    padding-top: 0.25rem;
  }
  h1 {
    margin: 0;
    font-size: clamp(2.5rem, 4.6vw, 4rem);
    font-weight: 800;
    line-height: 1;
  }
  h1[data-small='true'] {
    align-self: center;
    color: var(--mist);
    font-size: 1.625rem;
    font-weight: 700;
  }
  .pc-table-brief {
    width: 100%;
    margin: 0;
  }
  .pc-table-answer,
  .pc-table-rest {
    display: block;
  }
  .pc-table-answer {
    font-size: clamp(2rem, 3.5vw, 3.25rem);
    font-weight: 800;
    line-height: 1.02;
    text-wrap: balance;
  }
  .pc-table-answer strong {
    color: var(--pink);
    font-weight: inherit;
  }
  .pc-table-rest {
    margin-top: 0.375rem;
    color: var(--mist);
    font-size: 1.125rem;
  }
  .pc-table-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.75rem 1.5rem;
  }
  .pc-table-tabs {
    display: flex;
    overflow: hidden;
    border-radius: 999px;
    background: var(--navy-3);
  }
  .pc-table-tabs button {
    min-height: 2.75rem;
    padding: 0 1rem;
    border: 0;
    background: transparent;
    color: #fff;
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }
  .pc-table-tabs button:hover {
    background: #3b5578;
  }
  .pc-table-tabs button[aria-pressed='true'] {
    background: var(--pink);
    color: var(--navy);
  }
  .pc-table-tabs button:focus-visible {
    outline-offset: -5px;
  }
  .pc-table-add {
    width: 15rem;
  }

  ol {
    --card: clamp(10rem, 13.5vw, 14.5rem);
    display: grid;
    flex: 1;
    margin: 1.5rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    min-width: 0;
  }
  li:hover,
  li:focus-within {
    z-index: 4;
  }
  li[data-following] {
    z-index: 5;
  }
  li[data-dragging] {
    z-index: 6;
  }
  .pc-table-pick {
    display: grid;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: grab;
    /* A finger can still scroll the page up and down; sideways moves the card. */
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
  }
  li[data-dragging] .pc-table-pick {
    cursor: grabbing;
  }
  .pc-table-card {
    position: relative;
    z-index: 1;
    display: block;
    padding: 0.4375rem 0.4375rem 0.625rem;
    border-radius: 6px;
    background: #fff;
    color: var(--navy);
    box-shadow: 0 14px 26px -10px rgb(0 0 0 / 70%);
    transition:
      translate 380ms cubic-bezier(0.3, 1.45, 0.5, 1),
      rotate 260ms ease-out,
      scale 200ms ease-out;
  }
  li[data-dragging] .pc-table-card {
    scale: 1.06;
    transition:
      rotate 120ms ease-out,
      scale 200ms ease-out;
  }
  /* A job's towns trail a little behind it, and all spring back together. */
  li[data-following] .pc-table-card {
    transition:
      translate 160ms ease-out,
      rotate 260ms ease-out;
  }
  li[data-leads] .pc-table-card,
  li[data-leads] .pc-table-job {
    background: var(--pink);
  }
  .pc-table-photo {
    display: flex;
    overflow: hidden;
    aspect-ratio: 1.4;
    gap: 3px;
    border-radius: 3px;
  }
  .pc-table-photo span {
    min-width: 0;
    flex: 1;
  }
  .pc-table-stamp {
    position: absolute;
    top: -1.125rem;
    left: -1.125rem;
    rotate: -10deg;
    filter: drop-shadow(0 3px 5px rgb(0 0 0 / 35%));
  }
  .pc-table-name,
  .pc-table-figure,
  .pc-table-beside {
    display: block;
    overflow: hidden;
    padding: 0 0.25rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-table-name {
    padding-top: 0.5rem;
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .pc-table-figure {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.05;
  }
  .pc-table-beside {
    min-height: 1.3em;
    font-size: 0.875rem;
    line-height: 1.3;
  }
  .pc-table-bar {
    background: var(--mist);
  }
  li[data-leads] .pc-table-bar {
    background: var(--pink);
  }
  li[data-unknown] .pc-table-bar {
    background: var(--navy-3);
  }
  .pc-table-value,
  .pc-table-under {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-table-value {
    font-size: 2.25rem;
    font-weight: 800;
    line-height: 1.1;
  }
  .pc-table-figure small,
  .pc-table-value small {
    margin-left: 0.25rem;
    font-family: var(--font-sans);
    font-size: 0.8125rem;
    font-weight: 500;
  }
  .pc-table-under {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
    line-height: 1.3;
  }
  .pc-table-hint {
    margin: 0;
    padding-top: 1rem;
    font-size: 0.9375rem;
    text-align: center;
  }
  .pc-table-hint-tap {
    display: none;
  }

  .pc-table-blank {
    position: absolute;
    inset: 11rem 0 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .pc-table-blank i {
    width: clamp(6rem, 22vw, 15rem);
    aspect-ratio: 1;
    margin: 0 -0.75rem;
    border: 2px dashed #8ea2bd;
    border-radius: 8px;
    background: var(--navy-2);
    rotate: -8deg;
  }
  .pc-table-blank i:nth-child(2) {
    z-index: 1;
    background: var(--navy-3);
    rotate: 0deg;
    translate: 0 -0.75rem;
  }
  .pc-table-blank i:nth-child(3) {
    rotate: 8deg;
  }

  .pc-table-job {
    position: relative;
    padding: 1rem 1.125rem 0.875rem;
    border-radius: 8px;
    background: var(--mist);
    box-shadow: 0 14px 26px -10px rgb(0 0 0 / 70%);
    color: var(--navy);
    transition:
      translate 380ms cubic-bezier(0.3, 1.45, 0.5, 1),
      rotate 260ms ease-out;
    animation: pc-table-appear 320ms ease-out backwards;
  }
  .pc-table-job h2,
  .pc-table-loose {
    margin: 0;
    font-size: 1.625rem;
    font-weight: 800;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }
  .pc-table-job a {
    color: inherit;
    text-decoration: none;
  }
  .pc-table-job a::after {
    position: absolute;
    border-radius: 8px;
    content: '';
    inset: 0;
  }
  .pc-table-job a:focus-visible {
    outline: none;
  }
  .pc-table-job a:focus-visible::after {
    outline: 3px solid #fff;
    outline-offset: 3px;
  }
  @media (hover: hover) {
    .pc-table-job a:hover {
      text-decoration: underline;
      text-decoration-thickness: 2px;
      text-underline-offset: 3px;
    }
  }
  .pc-table-job p {
    overflow: hidden;
    margin: 0.25rem 0 0;
    font-size: 0.875rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-table-step {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.625rem;
  }
  .pc-table-step strong {
    font-size: 1.875rem;
    font-weight: 800;
  }
  .pc-table-step button {
    position: relative;
    z-index: 1;
    width: 2.75rem;
    height: 2.75rem;
    flex: none;
    border: 0;
    border-radius: 50%;
    background: var(--navy);
    color: #fff;
    font-size: 1.25rem;
    line-height: 1;
    cursor: pointer;
    touch-action: manipulation;
  }
  .pc-table-step button:hover:not(:disabled) {
    background: #3b5578;
  }
  .pc-table-step button:focus-visible {
    outline-color: var(--navy);
  }
  .pc-table-step button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .pc-table-empty {
    display: grid;
    min-height: 3.5rem;
    place-items: center;
    margin-top: 0.75rem;
    padding: 0.75rem;
    border: 2px dashed #8ea2bd;
    border-radius: 8px;
    color: #fff;
    font-weight: 600;
    text-align: center;
    text-decoration: none;
  }
  .pc-table-empty:hover {
    background: var(--navy-2);
  }

  @media (max-width: 1280px) {
    .pc-table-tools {
      column-gap: 1.125rem;
    }
    .pc-table-tabs button {
      padding: 0 0.8125rem;
    }
    .pc-table-add {
      width: 12.5rem;
    }
  }
  @media (min-width: 761px) {
    /* Every card on its bar. The bars share the height the page has left. */
    [data-tab='ranked'] {
      /* The bars are sized from this box, so they mustn't push it in return. */
      contain: size;
      min-height: 26rem;
      grid-auto-columns: minmax(0, 13rem);
      grid-auto-flow: column;
      align-items: end;
      justify-content: center;
      gap: 0.875rem;
    }
    [data-tab='ranked'] li {
      --column-width: min(13rem, (var(--wide) - (var(--count) - 1) * 0.875rem) / var(--count));
      --room: calc(var(--tall) - var(--column-width) * 0.72 - 6.25rem);
    }
    [data-tab='ranked'] .pc-table-card {
      margin-bottom: 0.625rem;
      rotate: -1.5deg;
    }
    [data-tab='ranked'] li:nth-child(even) .pc-table-card {
      rotate: 1.5deg;
    }
    .pc-table-bar,
    .pc-table-words {
      grid-area: 2 / 1;
    }
    .pc-table-bar {
      height: max(5.25rem, var(--share) * var(--room));
      border-radius: 6px 6px 0 0;
      transition: height 520ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .pc-table-words {
      min-width: 0;
      padding: 0.75rem 0.375rem 0;
      text-align: center;
    }
    .pc-table-words {
      color: var(--navy);
    }
    li[data-unknown] .pc-table-words {
      color: #fff;
    }

    /* Each job over its hand of towns, the hands side by side. */
    [data-tab='job'] {
      grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
      align-content: safe center;
      align-items: start;
    }
    [data-tab='job'] li {
      --slip: min(var(--card) * 0.94, (100% - 2.5rem - var(--card)) / var(--gaps, 1));
      grid-column: var(--column);
      grid-row: calc(var(--row) + 1);
      width: var(--card);
      justify-self: center;
      left: calc(var(--off, 0) * var(--slip));
      padding-bottom: 2.25rem;
    }
    [data-tab='job'] li[data-lead] {
      grid-row: var(--row);
      width: min(17.5rem, calc(100% - 1.5rem));
      padding-bottom: 2.75rem;
    }
    [data-tab='job'] li[data-lead='empty'] {
      grid-row: var(--row) / span 2;
    }
    .pc-table-job {
      rotate: -1.5deg;
      cursor: grab;
      touch-action: pan-y;
      user-select: none;
      -webkit-user-select: none;
    }
    .pc-table-job a {
      cursor: inherit;
      /* Holding a finger on the card drags it instead of previewing the link. */
      -webkit-touch-callout: none;
    }
    li[data-dragging] .pc-table-job {
      cursor: grabbing;
      transition: rotate 120ms ease-out;
    }
    li[data-target] .pc-table-job {
      outline: 4px solid #fff;
      rotate: 0deg;
    }
    li:nth-child(even) .pc-table-job {
      rotate: 1.5deg;
    }
    .pc-table-empty {
      min-height: 11rem;
      margin-top: 2.25rem;
    }
    .pc-table-loose {
      padding-top: 1rem;
      text-align: center;
    }
    [data-tab='job'] .pc-table-pick {
      margin-top: var(--dip);
    }
    [data-tab='job'] .pc-table-card {
      rotate: var(--tilt);
    }
    [data-tab='job'] .pc-table-bar,
    [data-tab='job'] .pc-table-words {
      display: none;
    }
    li[data-target] .pc-table-pick .pc-table-card,
    li .pc-table-pick[aria-pressed='true'] .pc-table-card {
      outline: 4px solid #fff;
      outline-offset: 2px;
      scale: 1.05;
      rotate: 0deg;
    }
  }
  @keyframes pc-table-appear {
    from {
      opacity: 0;
      translate: 0 -0.75rem;
    }
  }

  /* On a phone the same cards lie in a list, with the bars running sideways. */
  @media (max-width: 760px) {
    .pc-table {
      min-height: calc(100svh - 3.5rem);
      padding: 0 1rem 1.25rem;
    }
    .pc-table-rest {
      font-size: 1rem;
    }
    .pc-table-tools,
    .pc-table-add {
      width: 100%;
    }
    .pc-table-tabs {
      flex: 1;
    }
    .pc-table-tabs button {
      flex: 1 1 auto;
      /* Six tabs have to share the narrowest phones. */
      padding: 0 min(0.25rem, 1vw);
      font-size: min(0.8125rem, 3.3vw);
    }
    ol {
      flex: none;
      gap: 0.375rem;
      margin: 1.25rem -0.5rem 0;
    }
    li[data-lead] {
      margin: 0.75rem 0.5rem 0.25rem;
    }
    li[data-lead]:first-child {
      margin-top: 0;
    }
    .pc-table-pick {
      grid-template-columns: 5rem minmax(0, 1fr) auto;
      gap: 0.125rem 0.75rem;
      align-items: end;
      padding: 0.5rem;
      cursor: pointer;
      touch-action: manipulation;
    }
    .pc-table-pick[aria-pressed='true'] {
      background: var(--navy-3);
    }
    .pc-table-card,
    .pc-table-words {
      display: contents;
    }
    .pc-table-photo {
      width: 5rem;
      aspect-ratio: auto;
      height: 3.75rem;
      grid-area: 1 / 1 / 4 / 2;
      align-self: center;
      border: 3px solid #fff;
      border-radius: 5px;
    }
    .pc-table-stamp {
      position: relative;
      top: auto;
      left: auto;
      width: 2.25rem;
      grid-area: 1 / 1 / 4 / 2;
      place-self: start;
      margin: -0.375rem 0 0 -0.375rem;
    }
    .pc-table-stamp :global(svg) {
      width: 100%;
      height: auto;
    }
    .pc-table-figure,
    .pc-table-beside {
      display: none;
    }
    .pc-table-name {
      padding: 0;
      color: #fff;
      font-size: 1.25rem;
      grid-area: 1 / 2;
    }
    .pc-table-value {
      grid-area: 1 / 3;
      font-size: 1.5rem;
    }
    li[data-leads] .pc-table-value {
      color: var(--pink);
    }
    li[data-leads] .pc-table-card {
      background: none;
    }
    .pc-table-under {
      margin: 0;
      grid-area: 2 / 2 / auto / 4;
    }
    .pc-table-bar {
      width: max(0.25rem, calc(var(--share) * 100%));
      height: 0.625rem;
      grid-area: 3 / 2 / auto / 4;
      border-radius: 5px;
      transition: width 520ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .pc-table-hint-drag {
      display: none;
    }
    .pc-table-hint-tap {
      display: inline;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pc-table-card,
    .pc-table-job,
    .pc-table-bar {
      animation: none;
      transition: none;
    }
  }
</style>
