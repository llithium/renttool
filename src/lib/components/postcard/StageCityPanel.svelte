<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { City } from '$lib/types';
  import type { OfferReading } from '$lib/homeSaved';
  import { money } from '$lib/format';
  import { housingWords } from '$lib/postcard';
  import type { HousingChoice } from '$lib/planning';
  import CityFront from './CityFront.svelte';
  import Stamp from './Stamp.svelte';

  /** The postcard that turns over when you fly to a city on the home map. */
  let {
    city,
    offer,
    housing,
    hasCosts,
    looking = false,
    actions
  }: {
    city: City;
    offer: OfferReading;
    housing: HousingChoice;
    hasCosts: boolean;
    looking?: boolean;
    actions: Snippet;
  } = $props();
</script>

<article class="pc-stage-card" data-testid="stage-city">
  <CityFront place={city} variant="mini" heading="h2" />
  {#if offer.rent == null}
    <p class="pc-stage-none" role="status">
      {looking ? 'Looking up rent here…' : 'No rent estimate here yet.'}
    </p>
  {:else}
    <div class="pc-stage-read">
      <Stamp
        size={92}
        fit={offer.reading.fit}
        share={offer.reading.share}
        description={`Rent uses ${offer.reading.percentLabel} of the ceiling`}
      />
      <div>
        <p class="pc-stage-rent pc-display">{money(offer.rent)}</p>
        <p class="pc-stage-note">
          {housingWords(housing).rent}, of a {money(offer.ceiling)} ceiling
        </p>
        <p class="pc-stage-verdict">{offer.reading.shortVerdict}</p>
      </div>
    </div>
    {#if offer.left != null}
      <p class="pc-stage-keep">
        {#if offer.left >= 0}
          You'd keep <b>{money(offer.left)}</b> a month after {hasCosts
            ? 'taxes, rent, and your costs'
            : 'taxes and rent'}.
        {:else}
          You'd be short <b>{money(-offer.left)}</b> a month after {hasCosts
            ? 'taxes, rent, and your costs'
            : 'taxes and rent'}.
        {/if}
      </p>
    {/if}
  {/if}
  <div class="pc-stage-acts">{@render actions()}</div>
</article>

<style>
  .pc-stage-card {
    overflow: hidden;
    border-radius: 8px;
    background: #fff;
    color: var(--navy);
  }
  .pc-stage-read {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1rem 1.25rem 0.625rem;
  }
  .pc-stage-rent {
    margin: 0;
    font-size: 2.25rem;
    font-weight: 800;
    line-height: 1;
  }
  .pc-stage-note {
    margin: 0.25rem 0 0;
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-stage-verdict {
    margin: 0.375rem 0 0;
    font-weight: 700;
  }
  .pc-stage-keep,
  .pc-stage-none {
    margin: 0;
    padding: 0 1.25rem 0.875rem;
  }
  .pc-stage-none {
    padding-top: 1rem;
  }
  .pc-stage-acts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 0 1.25rem 1.25rem;
  }
  .pc-stage-acts > :global(*) {
    flex: 1 0 auto;
  }
</style>
