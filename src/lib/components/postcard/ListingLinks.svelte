<script lang="ts">
  import type { City } from '$lib/types';
  import type { HousingChoice } from '$lib/planning';
  import { buildSearchLinks, type ListingCommute, type SearchLink } from '$lib/searchLinks';

  let {
    city,
    ceiling,
    housing,
    commute = null
  }: {
    city: City;
    ceiling: number | null;
    housing: HousingChoice;
    /** A drive to keep Zillow within, and `to`, where it goes ("your Denver job"). */
    commute?: { commute: ListingCommute; to: string } | null;
  } = $props();

  let links = $derived(buildSearchLinks(city, ceiling, housing, commute?.commute ?? null));
  let commuteNote = $derived(
    commute
      ? ` Zillow also keeps to homes within a ${commute.commute.maximum}-minute ${commute.commute.rushHour ? 'rush-hour' : 'off-peak'} drive of ${commute.to}.`
      : ''
  );

  function linkText(link: SearchLink): string {
    return [
      link.providerName,
      link.capDescription,
      link.commuteDescription && commute ? `${commute.commute.maximum}-min drive` : undefined
    ]
      .filter(Boolean)
      .join(', ');
  }
</script>

<section class="pc-section" aria-labelledby="listings-heading" id="listing-search">
  <h2 id="listings-heading" class="pc-h2">See what's listed</h2>
  <p class="pc-lede">
    {ceiling != null
      ? 'Zillow and Apartments.com open already filtered to your ceiling. Zumper and HotPads open to the city.'
      : 'Each site opens to the city. Add a salary and the first two filter to your ceiling.'}{commuteNote}
  </p>
  <div class="pc-listings">
    {#each links as link (link.provider)}
      <a
        class="pc-btn pc-btn-dark pc-btn-lg"
        href={link.url}
        target="_blank"
        rel="noopener"
        data-provider={link.provider}>{linkText(link)}</a
      >
    {/each}
  </div>
</section>

<style>
  .pc-listings {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-top: 1.25rem;
  }
  @media (max-width: 600px) {
    .pc-listings a {
      flex: 1 1 100%;
    }
  }
</style>
