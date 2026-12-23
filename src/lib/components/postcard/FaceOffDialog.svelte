<script lang="ts">
  import { onMount } from 'svelte';
  import { shortName } from '$lib/compare/brief';
  import { faceOff, type TableCard } from '$lib/compare/cardTable';
  import type { HousingChoice, PlanningOptions } from '$lib/planning';
  import { housingWords, readRent } from '$lib/postcard';
  import CityPicture from './CityPicture.svelte';
  import Stamp from './Stamp.svelte';

  /** Two cities' postcards side by side, with what sets them apart. */
  let {
    pair,
    options,
    housing,
    hrefFor,
    onclose
  }: {
    pair: [TableCard, TableCard];
    options: PlanningOptions;
    housing: HousingChoice;
    hrefFor: (name: string) => string;
    onclose: () => void;
  } = $props();

  let words = $derived(housingWords(housing));
  let facts = $derived(faceOff(pair, options, words.rent));
  let sides = $derived(
    pair.map((card) => ({
      ...card,
      name: card.view.city.name,
      reading: readRent(card.view.rent.amount, card.view.rentBudget.amount)
    }))
  );

  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());
</script>

<!-- Clicking the backdrop is a shortcut; Escape and the Close button do the same. -->
<dialog
  bind:this={dialog}
  aria-labelledby="face-off-heading"
  {onclose}
  onclick={(event) => {
    if (event.target === dialog) dialog.close();
  }}
>
  <div class="pc-face">
    <h2 id="face-off-heading" class="pc-display">{facts.headline}</h2>
    <table>
      <thead>
        <tr>
          {#each sides as side, index (side.name)}
            {#if index === 1}<td></td>{/if}
            <th scope="col">
              <span class="pc-face-card" data-side={index}>
                <span class="pc-face-photo"
                  ><CityPicture city={side.input.city} sizes="16rem" /></span
                >
                <span class="pc-face-name pc-display">{shortName(side.name)}</span>
                <span class="pc-face-stamp"
                  ><Stamp
                    size={72}
                    fit={side.reading.fit}
                    share={side.reading.share}
                    description={side.view.rent.amount == null
                      ? `No ${words.short} rent estimate`
                      : `${words.rent} uses ${side.reading.percentLabel} of the ceiling`}
                  /></span
                >
              </span>
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each facts.rows as row (row.label)}
          <tr>
            {#each row.values as value, index (index)}
              {#if index === 1}<th scope="row">{row.label}</th>{/if}
              <td
                >{#if row.better === index}<strong>{value}</strong><span class="sr-only">
                    (better)</span
                  >{:else}{value}{/if}</td
              >
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
    {#if facts.match}<p class="pc-face-match">{facts.match}</p>{/if}
    <div class="pc-face-acts">
      {#each sides as side (side.name)}
        <a href={hrefFor(side.name)}>Open {shortName(side.name)}</a>
      {/each}
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" autofocus onclick={() => dialog.close()}>Close</button>
    </div>
  </div>
</dialog>

<style>
  dialog {
    width: min(44rem, calc(100% - 1.5rem));
    max-width: none;
    max-height: calc(100dvh - 1.5rem);
    margin: auto;
    padding: 0;
    overflow: auto;
    border: 0;
    border-radius: 8px;
    background: #fff;
    color: var(--navy);
  }
  dialog::backdrop {
    background: rgb(12 20 33 / 72%);
  }
  .pc-face {
    padding: 2rem;
  }
  h2 {
    margin: 0;
    font-size: 2.125rem;
    font-weight: 800;
    line-height: 1.05;
    text-align: center;
    text-wrap: balance;
  }
  table {
    width: 100%;
    margin-top: 1.5rem;
    border-collapse: collapse;
    table-layout: fixed;
  }
  thead td {
    width: 24%;
  }
  thead th {
    padding: 0 0 0.75rem;
  }
  .pc-face-card {
    position: relative;
    display: block;
    padding: 0.5rem 0.5rem 0;
    border-radius: 6px;
    background: var(--navy);
    color: #fff;
  }
  .pc-face-card[data-side='0'] {
    rotate: -2deg;
    animation: pc-face-left 420ms cubic-bezier(0.22, 1.2, 0.36, 1) backwards;
  }
  .pc-face-card[data-side='1'] {
    rotate: 2deg;
    animation: pc-face-right 420ms cubic-bezier(0.22, 1.2, 0.36, 1) backwards;
  }
  .pc-face-photo {
    display: block;
    height: 9rem;
    overflow: hidden;
    border-radius: 3px;
  }
  .pc-face-name {
    display: block;
    padding: 0.625rem 0.25rem 0.75rem;
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .pc-face-stamp {
    position: absolute;
    top: -0.5rem;
    right: -0.5rem;
  }
  tbody td,
  tbody th {
    padding: 0.6875rem 0.25rem;
    border-top: 1px solid var(--line);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  tbody td {
    font-size: 1.125rem;
  }
  tbody th {
    color: var(--muted);
    font-size: 0.875rem;
    font-weight: 400;
  }
  strong {
    background: linear-gradient(transparent 62%, var(--pink) 62%);
    font-weight: 700;
  }
  .pc-face-match {
    margin: 0.75rem 0 0;
    padding-top: 1rem;
    border-top: 1.5px solid var(--navy);
    text-align: center;
    text-wrap: balance;
  }
  .pc-face-acts {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    margin-top: 1.25rem;
  }
  .pc-face-acts a,
  .pc-face-acts button {
    display: inline-flex;
    min-height: 2.75rem;
    align-items: center;
    padding: 0 1.125rem;
    border: 1.5px solid #c5cdd5;
    border-radius: 999px;
    background: #fff;
    color: var(--navy);
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .pc-face-acts a:hover {
    border-color: var(--navy);
  }
  .pc-face-acts button {
    border-color: var(--navy);
    background: var(--navy);
    color: #fff;
  }
  @keyframes pc-face-left {
    from {
      opacity: 0;
      translate: -3rem 1rem;
      rotate: -14deg;
    }
  }
  @keyframes pc-face-right {
    from {
      opacity: 0;
      translate: 3rem 1rem;
      rotate: 14deg;
    }
  }
  @media (max-width: 600px) {
    .pc-face {
      padding: 1.25rem 1rem;
    }
    h2 {
      font-size: 1.5rem;
    }
    .pc-face-photo {
      height: 5.5rem;
    }
    .pc-face-name {
      font-size: 1.125rem;
    }
    tbody td {
      font-size: 1rem;
    }
    tbody th {
      font-size: 0.8125rem;
    }
    .pc-face-stamp :global(svg) {
      width: 3.25rem;
      height: 3.25rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pc-face-card[data-side] {
      animation: none;
    }
  }
</style>
