<script lang="ts">
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import {
    DECISION_CRITERIA,
    type ComparisonView,
    type DecisionCriterion
  } from '$lib/compare/decision';
  import { briefSentence, criterionLabel, shortName } from '$lib/compare/brief';
  import {
    driveSentence,
    rankCards,
    type RankedCard,
    type TableCard,
    type TableOrder
  } from '$lib/compare/cardTable';
  import { money } from '$lib/format';
  import type { HousingChoice, PlanningOptions } from '$lib/planning';
  import CityPicture from './CityPicture.svelte';
  import FaceOffDialog from './FaceOffDialog.svelte';

  /**
   * Every city as a postcard standing on a bar, ranked by one figure. Dropping a
   * card on another, or picking two, sets that pair side by side.
   */
  let {
    cards,
    analysis,
    criterion = $bindable(),
    housing,
    options,
    hrefFor
  }: {
    cards: readonly TableCard[];
    analysis: ComparisonView;
    criterion: DecisionCriterion;
    housing: HousingChoice;
    options: PlanningOptions;
    hrefFor: (name: string) => string;
  } = $props();

  let byDrive = $state(false);
  let hasDrives = $derived(cards.some((card) => card.driveMinutes != null));
  let order = $derived<TableOrder>(byDrive && hasDrives ? 'drive' : criterion);
  let ranked = $derived(rankCards(cards, order));
  let orders = $derived<{ key: TableOrder; label: string }[]>([
    ...DECISION_CRITERIA.map(({ key }) => ({ key, label: criterionLabel(key, housing) })),
    ...(hasDrives ? [{ key: 'drive' as const, label: 'Shortest drive' }] : [])
  ]);

  function rankBy(next: TableOrder) {
    byDrive = next === 'drive';
    if (next !== 'drive') criterion = next;
  }

  const unit = $derived(
    { afterRent: 'left a month', rent: 'a month', takeHome: 'a month', drive: '' }[order]
  );
  const under = (card: RankedCard) => card.job?.title ?? `on ${money(card.view.salary)}`;
  const spoken = (card: RankedCard) =>
    [card.name, card.value == null ? card.label : `${card.label} ${unit}`.trim(), under(card)].join(
      ', '
    );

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
    columns: { name: string; left: number; right: number }[];
  } | null = null;
  let justDragged = false;

  function pressed(event: PointerEvent, name: string) {
    justDragged = false;
    if (event.button !== 0 || !matchMedia('(min-width: 761px)').matches) return;
    const columns = Array.from(list.children, (item, index) => {
      const { left, right } = item.getBoundingClientRect();
      return { name: ranked[index].name, left, right };
    });
    const own = columns.find((column) => column.name === name)!;
    press = {
      id: event.pointerId,
      name,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      centre: (own.left + own.right) / 2,
      columns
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
    const { top, bottom } = list.getBoundingClientRect();
    const name = press.name;
    target =
      event.clientY < top - 40 || event.clientY > bottom + 40
        ? null
        : (press.columns.find(
            (column) => column.name !== name && at > column.left && at < column.right
          )?.name ?? null);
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
    <div class="pc-table-orders" role="group" aria-label="Rank by">
      {#each orders as option (option.key)}
        <button type="button" aria-pressed={order === option.key} onclick={() => rankBy(option.key)}
          >{option.label}</button
        >
      {/each}
    </div>
    <p class="pc-table-brief pc-display" data-testid="decision-brief" aria-live="polite">
      {order === 'drive' ? driveSentence(ranked) : briefSentence(analysis, order)}
    </p>
  </div>

  <ol bind:this={list} data-picking={picked ? 'true' : undefined}>
    {#each ranked as card, index (card.name)}
      <li
        animate:flip={{ duration: prefersReducedMotion.current ? 0 : 520, easing: cubicOut }}
        data-dragging={drag?.name === card.name ? 'true' : undefined}
        data-target={target === card.name ? 'true' : undefined}
        data-leads={card.leads ? 'true' : undefined}
        style:--share={card.share}
        style:--turn={index}
        data-testid="table-card"
      >
        <button
          type="button"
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
            <span class="pc-table-photo"><CityPicture city={card.input.city} sizes="12rem" /></span>
            <span class="pc-table-name pc-display">{shortName(card.name)}</span>
          </span>
          <span class="pc-table-bar"></span>
          <span class="pc-table-words">
            <span class="pc-table-value pc-display">{card.label}</span>
            <span class="pc-table-under">{under(card)}</span>
          </span>
        </button>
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
  .pc-table-orders {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .pc-table-orders button {
    min-height: 2.75rem;
    padding: 0 1rem;
    border: 1.5px solid #5b7191;
    border-radius: 999px;
    background: transparent;
    color: #fff;
    font-size: 0.9375rem;
    cursor: pointer;
  }
  .pc-table-orders button:hover {
    border-color: #fff;
  }
  .pc-table-orders button[aria-pressed='true'] {
    border-color: var(--pink);
    background: var(--pink);
    color: var(--navy);
    font-weight: 600;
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
  li button {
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
  li[data-dragging] button {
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
  button[aria-pressed='true'] .pc-table-card {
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
    .pc-table-orders button {
      padding: 0 0.875rem;
      font-size: 0.875rem;
    }
    ol {
      grid-auto-columns: auto;
      grid-auto-flow: row;
      justify-content: stretch;
      gap: 0.375rem;
      margin: 1.25rem -0.5rem 1rem;
    }
    li button {
      display: grid;
      grid-template-columns: 4.5rem minmax(0, 1fr) auto;
      gap: 0.125rem 0.75rem;
      align-items: end;
      padding: 0.5rem;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
    }
    button[aria-pressed='true'] {
      background: var(--navy-3);
    }
    .pc-table-orders button[aria-pressed='true'] {
      background: var(--pink);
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
    .pc-table-hint-drag {
      display: none;
    }
    .pc-table-hint-tap {
      display: inline;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pc-table-card,
    .pc-table-bar {
      animation: none;
      transition: none;
    }
  }
</style>
