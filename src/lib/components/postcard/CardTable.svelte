<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { ComparisonView, DecisionCriterion } from '$lib/compare/decision';
  import { briefSentence, shortName } from '$lib/compare/brief';
  import {
    driveSentence,
    rankCards,
    type RankedCard,
    type TableCard,
    type TableOrder
  } from '$lib/compare/cardTable';
  import {
    dealHands,
    HAND_COLUMNS,
    handsSentence,
    placeHands,
    type Hand,
    type TableJob
  } from '$lib/compare/jobHands';
  import { money } from '$lib/format';
  import { MAX_SALARY } from '$lib/salary';
  import type { HousingChoice, PlanningOptions } from '$lib/planning';
  import CityPicture from './CityPicture.svelte';
  import FaceOffDialog from './FaceOffDialog.svelte';

  /**
   * Every city as a postcard, either in the hand of the saved job it was picked
   * for, or standing on a bar and ranked by one figure. Dropping a card on
   * another, or picking two, sets that pair side by side.
   */
  let {
    cards,
    jobs,
    analysis,
    criterion = $bindable(),
    housing,
    options,
    hrefFor,
    onsalary
  }: {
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
  let tab = $derived<Tab>(
    chosen === 'job' && jobs.length ? 'job' : chosen === 'drive' && hasDrives ? 'drive' : criterion
  );
  let order = $derived<TableOrder>(tab === 'job' ? 'afterRent' : tab);
  let ranked = $derived(rankCards(cards, order));
  let tabs = $derived<{ key: Tab; label: string }[]>([
    ...(jobs.length ? [{ key: 'job' as const, label: 'By job' }] : []),
    { key: 'afterRent', label: 'Money left' },
    { key: 'rent', label: 'Rent' },
    { key: 'takeHome', label: 'Take-home' },
    ...(hasDrives ? [{ key: 'drive' as const, label: 'Drive' }] : [])
  ]);

  function choose(next: Tab) {
    chosen = next;
    if (next !== 'job' && next !== 'drive') criterion = next;
  }

  // One list for both looks, so a card glides from its hand to its bar and back.
  interface Item {
    key: string;
    lead: Hand | null;
    card: RankedCard | null;
    place: string;
  }
  let width = $state(1100);
  let hands = $derived(tab === 'job' ? dealHands(cards, jobs) : []);
  let items = $derived.by((): Item[] => {
    if (tab !== 'job')
      return ranked.map((card) => ({ key: card.name, lead: null, card, place: '' }));
    const places = placeHands(
      hands.map((hand) => hand.cards.length),
      Math.floor(width / 136)
    );
    return hands.flatMap((hand, index) => {
      const { row, start, end } = places[index];
      const at = `--column: ${start} / ${end}; --row: ${row * 2 + 1};`;
      const middle = (hand.cards.length - 1) / 2;
      return [
        { key: `job:${hand.job?.id ?? ''}`, lead: hand, card: null, place: at },
        ...hand.cards.map((card, position) => ({
          key: card.name,
          lead: null,
          card,
          place: `${at} --in-hand: ${hand.cards.length}; --off: ${position - middle};`
        }))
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

  const STEP = 1_000;
  const stepped = (salary: number, by: number) => Math.min(MAX_SALARY, Math.max(STEP, salary + by));

  const unit = $derived(
    { afterRent: 'left a month', rent: 'a month', takeHome: 'a month', drive: '' }[order]
  );
  const under = (card: RankedCard) =>
    tab === 'job' && card.job
      ? card.driveMinutes == null
        ? ''
        : `${card.driveMinutes} min drive`
      : (card.job?.title ?? `on ${money(card.view.salary)}`);
  const spoken = (card: RankedCard) =>
    [card.name, card.value == null ? card.label : `${card.label} ${unit}`.trim(), under(card)]
      .filter(Boolean)
      .join(', ');

  // Picking two cards, which works the same by mouse, touch and keyboard.
  let pickedName = $state<string | null>(null);
  let picked = $derived(ranked.find((card) => card.name === pickedName) ?? null);
  let facing = $state<[string, string] | null>(null);
  let pair = $derived.by((): [TableCard, TableCard] | null => {
    if (!facing) return null;
    const [first, second] = ranked.filter((card) => facing!.includes(card.name));
    return first && second ? [first, second] : null;
  });

  function pick(name: string) {
    if (!picked) pickedName = name;
    else if (picked.name === name) pickedName = null;
    else face(picked.name, name);
  }

  function face(a: string, b: string) {
    pickedName = null;
    facing = [a, b];
  }

  // Dragging a card onto another. Only where cards stand in columns: in the phone
  // list the finger is scrolling.
  let list: HTMLOListElement;
  let drag = $state<{ name: string; x: number; y: number; tilt: number } | null>(null);
  let target = $state<string | null>(null);
  let press: {
    id: number;
    name: string;
    x: number;
    y: number;
    lastX: number;
    centre: number;
    spots: { name: string; left: number; right: number; top: number; bottom: number }[];
  } | null = null;
  let justDragged = false;

  function pressed(event: PointerEvent, name: string) {
    justDragged = false;
    if (event.button !== 0 || !matchMedia('(min-width: 761px)').matches) return;
    const floor = list.getBoundingClientRect();
    const spots = Array.from(list.querySelectorAll<HTMLElement>('li[data-card]'), (item) => {
      const { left, right, top, bottom } = item.getBoundingClientRect();
      // Bars differ in height, so there the whole column counts.
      return tab === 'job'
        ? { name: item.dataset.card!, left, right, top, bottom }
        : { name: item.dataset.card!, left, right, top: floor.top - 40, bottom: floor.bottom + 40 };
    });
    const own = spots.find((spot) => spot.name === name)!;
    press = {
      id: event.pointerId,
      name,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      centre: (own.left + own.right) / 2,
      spots
    };
  }

  function moved(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    const x = event.clientX - press.x;
    const y = event.clientY - press.y;
    if (!drag) {
      if (Math.hypot(x, y) < 7) return;
      (event.currentTarget as HTMLElement).setPointerCapture(press.id);
      pickedName = null;
    }
    const speed = event.clientX - press.lastX;
    press.lastX = event.clientX;
    const tilt = Math.max(-12, Math.min(12, (drag?.tilt ?? 0) * 0.8 + speed * 0.5));
    drag = { name: press.name, x, y, tilt };
    const at = press.centre + x;
    const name = press.name;
    target =
      press.spots.find(
        (spot) =>
          spot.name !== name &&
          at > spot.left &&
          at < spot.right &&
          event.clientY > spot.top &&
          event.clientY < spot.bottom
      )?.name ?? null;
  }

  function released(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    if (drag) {
      justDragged = true;
      if (event.type === 'pointerup' && target) face(target, drag.name);
    }
    press = null;
    drag = null;
    target = null;
  }

  function clicked(name: string) {
    // The click that ends a drag isn't a pick.
    if (justDragged) justDragged = false;
    else pick(name);
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !facing) pickedName = null;
  }}
/>

<section class="pc-table" aria-label="Decision brief">
  <div class="pc-table-head">
    <div class="pc-table-tabs" role="group" aria-label="Arrange the cards">
      {#each tabs as option (option.key)}
        <button type="button" aria-pressed={tab === option.key} onclick={() => choose(option.key)}
          >{option.label}</button
        >
      {/each}
    </div>
    <p class="pc-table-brief pc-display" data-testid="decision-brief" aria-live="polite">
      {tab === 'job'
        ? handsSentence(hands)
        : tab === 'drive'
          ? driveSentence(ranked)
          : briefSentence(analysis, tab)}
    </p>
  </div>

  <ol
    bind:this={list}
    bind:clientWidth={width}
    data-tab={tab === 'job' ? 'job' : 'ranked'}
    style:--columns={HAND_COLUMNS}
  >
    {#each items as { key, lead, card, place }, index (key)}
      <li
        animate:glide
        style={place}
        style:--share={card?.share}
        style:--turn={index}
        data-card={card?.name}
        data-lead={lead ? (lead.cards.length ? 'cards' : 'empty') : undefined}
        data-dragging={card && drag?.name === card.name ? 'true' : undefined}
        data-target={card && target === card.name ? 'true' : undefined}
        data-leads={card?.leads ? 'true' : undefined}
        data-testid={lead ? 'table-lead' : 'table-card'}
      >
        {#if lead?.job}
          {@const job = lead.job}
          <div class="pc-table-job">
            <h2 class="pc-display">{job.title}</h2>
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
        {:else if card}
          <button
            type="button"
            class="pc-table-pick"
            aria-label={`Compare ${spoken(card)}`}
            aria-pressed={picked?.name === card.name}
            onpointerdown={(event) => pressed(event, card.name)}
            onpointermove={moved}
            onpointerup={released}
            onpointercancel={released}
            onclick={() => clicked(card.name)}
          >
            <span
              class="pc-table-card"
              style:translate={drag?.name === card.name ? `${drag.x}px ${drag.y}px` : undefined}
              style:rotate={drag?.name === card.name ? `${drag.tilt}deg` : undefined}
            >
              <span class="pc-table-photo"
                ><CityPicture city={card.input.city} sizes="12rem" /></span
              >
              <span class="pc-table-name pc-display">{shortName(card.name)}</span>
            </span>
            <span class="pc-table-bar"></span>
            <span class="pc-table-words">
              <span class="pc-table-value pc-display"
                >{card.label}{#if tab === 'job' && card.value != null}<small>
                    left</small
                  >{/if}</span
              >
              <span class="pc-table-under">{under(card)}</span>
            </span>
          </button>
        {/if}
      </li>
    {/each}
  </ol>

  <p class="pc-table-hint" aria-live="polite">
    {#if picked}
      {shortName(picked.name)} is picked. Now pick the city to put beside it.
    {:else}
      <span class="pc-table-hint-drag">Drop one card on another, or pick two,</span><span
        class="pc-table-hint-tap">Tap two cities</span
      > to see them side by side.
    {/if}
  </p>
</section>

{#if pair}
  <FaceOffDialog {pair} {options} {housing} {hrefFor} onclose={() => (facing = null)} />
{/if}

<style>
  .pc-table {
    margin-top: 1.75rem;
    padding: 1.75rem 1.75rem 1.25rem;
    overflow: hidden;
    border-radius: 8px;
    background: var(--navy);
    color: #fff;
  }
  .pc-table-head {
    display: grid;
    gap: 1.125rem;
  }
  .pc-table-tabs {
    display: flex;
    justify-self: start;
    padding: 0.25rem;
    border-radius: 999px;
    background: var(--navy-3);
  }
  .pc-table-tabs button {
    min-height: 2.75rem;
    padding: 0 1.125rem;
    border: 0;
    border-radius: 999px;
    background: transparent;
    color: #fff;
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }
  .pc-table-tabs button:hover {
    background: rgb(255 255 255 / 10%);
  }
  .pc-table-tabs button[aria-pressed='true'] {
    background: var(--pink);
    color: var(--navy);
  }
  .pc-table button:focus-visible {
    outline: 3px solid #fff;
    outline-offset: 3px;
  }
  .pc-table-brief {
    margin: 0;
    font-size: 1.75rem;
    font-weight: 700;
    line-height: 1.15;
  }
  ol {
    display: grid;
    grid-auto-columns: minmax(0, 12rem);
    grid-auto-flow: column;
    align-items: end;
    justify-content: center;
    gap: 1rem;
    margin: 1.75rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    min-width: 0;
  }
  li[data-dragging] {
    z-index: 5;
  }
  .pc-table-pick {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: center;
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
    margin: 0 0.25rem -0.375rem;
    padding: 0.375rem 0.375rem 0;
    border-radius: 5px;
    background: #fff;
    box-shadow: 0 10px 22px -10px rgb(0 0 0 / 60%);
    color: var(--navy);
    rotate: -1.5deg;
    transition:
      translate 380ms cubic-bezier(0.3, 1.45, 0.5, 1),
      rotate 200ms ease-out,
      scale 200ms ease-out;
  }
  li:nth-child(even) .pc-table-card {
    rotate: 1.5deg;
  }
  li[data-dragging] .pc-table-card {
    scale: 1.06;
    transition:
      rotate 120ms ease-out,
      scale 200ms ease-out;
  }
  li[data-target] .pc-table-card,
  .pc-table-pick[aria-pressed='true'] .pc-table-card {
    outline: 4px solid var(--pink);
    scale: 1.05;
    rotate: 0deg;
  }
  .pc-table-photo {
    display: block;
    height: 6.25rem;
    overflow: hidden;
    border-radius: 3px;
  }
  .pc-table-name {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: center;
    padding: 0.25rem 0;
    font-size: 1.125rem;
    font-weight: 700;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }
  .pc-table-bar {
    display: block;
    height: max(0.75rem, calc(var(--share) * 12rem));
    border-radius: 5px 5px 0 0;
    background: var(--navy-3);
    transition: height 520ms cubic-bezier(0.22, 1, 0.36, 1);
    animation: pc-table-rise 700ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
    animation-delay: calc(var(--turn) * 50ms);
  }
  li[data-leads] .pc-table-bar {
    background: var(--pink);
  }
  .pc-table-words {
    display: block;
    padding: 0.625rem 0 0.875rem;
    border-top: 1.5px solid #5b7191;
  }
  .pc-table-value,
  .pc-table-under {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    /* One line each, so every bar stands on the same floor. */
    white-space: nowrap;
  }
  .pc-table-value {
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1.1;
  }
  li[data-leads] .pc-table-value {
    color: var(--pink);
  }
  .pc-table-under {
    margin-top: 0.125rem;
    color: var(--mist);
    font-size: 0.8125rem;
    line-height: 1.25;
  }
  .pc-table-hint {
    margin: 0;
    padding-top: 0.25rem;
    color: var(--mist);
    font-size: 0.9375rem;
    text-align: center;
  }
  .pc-table-hint-tap {
    display: none;
  }
  .pc-table-job {
    padding: 0.875rem 1rem 0.75rem;
    border-radius: 8px;
    background: var(--navy-3);
    animation: pc-table-appear 320ms ease-out backwards;
  }
  .pc-table-job h2,
  .pc-table-loose {
    margin: 0;
    color: #fff;
    font-size: 1.375rem;
    font-weight: 800;
    line-height: 1.05;
    overflow-wrap: anywhere;
  }
  .pc-table-job p {
    overflow: hidden;
    margin: 0.25rem 0 0;
    color: var(--mist);
    font-size: 0.8125rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-table-step {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .pc-table-step strong {
    font-size: 1.5rem;
    font-weight: 800;
  }
  .pc-table-step button {
    width: 2.75rem;
    height: 2.75rem;
    flex: none;
    border: 1.5px solid #8c9bb0;
    border-radius: 50%;
    background: transparent;
    color: #fff;
    font-size: 1.25rem;
    line-height: 1;
    cursor: pointer;
    touch-action: manipulation;
  }
  .pc-table-step button:hover:not(:disabled) {
    border-color: #fff;
    background: rgb(255 255 255 / 10%);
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
    border: 2px dashed #5b7191;
    border-radius: 8px;
    color: #fff;
    font-weight: 600;
    text-align: center;
    text-decoration: none;
  }
  .pc-table-empty:hover {
    border-color: #fff;
  }
  .pc-table-empty:focus-visible {
    outline: 3px solid #fff;
    outline-offset: 3px;
  }
  .pc-table-value small {
    margin-left: 0.25rem;
    font-family: var(--font-sans);
    font-size: 0.8125rem;
    font-weight: 500;
  }

  /* Each job over its hand of towns, the hands side by side. */
  @media (min-width: 761px) {
    ol[data-tab='job'] {
      grid-auto-flow: row;
      grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
      align-items: start;
      justify-content: stretch;
      gap: 0;
    }
    [data-tab='job'] li {
      grid-column: var(--column);
      grid-row: calc(var(--row) + 1);
      width: min(9.75rem, calc((100% - 1.75rem) / var(--in-hand, 1)));
      justify-self: center;
      left: calc(var(--off, 0) * min(9.75rem, (100% - 1.75rem) / var(--in-hand, 1)));
    }
    [data-tab='job'] li[data-lead] {
      grid-row: var(--row);
      width: min(18rem, calc(100% - 1.5rem));
      margin-bottom: 1.5rem;
    }
    [data-tab='job'] li[data-lead='empty'] {
      grid-row: var(--row) / span 2;
    }
    .pc-table-empty {
      min-height: 9.5rem;
      margin-top: 1.5rem;
    }
    .pc-table-loose {
      padding-top: 0.875rem;
      text-align: center;
    }
    [data-tab='job'] .pc-table-words {
      padding-bottom: 1.5rem;
    }
    [data-tab='job'] .pc-table-pick {
      margin-top: calc(var(--off) * var(--off) * 0.375rem);
    }
    [data-tab='job'] .pc-table-card {
      rotate: calc(var(--off) * 4deg);
    }
    [data-tab='job'] li[data-target] .pc-table-card,
    [data-tab='job'] .pc-table-pick[aria-pressed='true'] .pc-table-card {
      rotate: 0deg;
    }
    [data-tab='job'] .pc-table-bar {
      height: 0;
      animation: none;
    }
    [data-tab='job'] .pc-table-words {
      border-top-color: transparent;
    }
  }
  @keyframes pc-table-appear {
    from {
      opacity: 0;
      translate: 0 -0.75rem;
    }
  }
  @keyframes pc-table-rise {
    from {
      height: 0;
    }
  }

  /* On a phone the same cards lie in a list, with the bars running sideways. */
  @media (max-width: 760px) {
    .pc-table {
      padding: 1.125rem;
    }
    .pc-table-brief {
      font-size: 1.375rem;
    }
    .pc-table-tabs {
      justify-self: stretch;
    }
    .pc-table-tabs button {
      flex: 1 1 auto;
      padding: 0 0.25rem;
      font-size: 0.8125rem;
    }
    ol {
      grid-auto-columns: auto;
      grid-auto-flow: row;
      justify-content: stretch;
      gap: 0.375rem;
      margin: 1.25rem -0.5rem 1rem;
    }
    .pc-table-pick {
      display: grid;
      grid-template-columns: 4.5rem minmax(0, 1fr) auto;
      gap: 0.125rem 0.75rem;
      align-items: end;
      padding: 0.5rem;
      text-align: left;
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
      height: 3.5rem;
      grid-row: 1 / 4;
      align-self: center;
      border: 3px solid #fff;
      border-radius: 5px;
    }
    .pc-table-name {
      min-height: 0;
      justify-content: flex-start;
      padding: 0;
      grid-area: 1 / 2;
      color: #fff;
    }
    .pc-table-value {
      grid-area: 1 / 3;
      font-size: 1.25rem;
    }
    .pc-table-under {
      margin: 0;
      grid-area: 2 / 2 / auto / 4;
    }
    .pc-table-bar {
      width: max(0.25rem, calc(var(--share) * 100%));
      height: 0.5rem;
      grid-area: 3 / 2 / auto / 4;
      border-radius: 4px;
      background: #5b7191;
      animation: none;
      transition: width 520ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    li[data-lead] {
      margin: 0.75rem 0.5rem 0.25rem;
    }
    li[data-lead]:first-child {
      margin-top: 0;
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
