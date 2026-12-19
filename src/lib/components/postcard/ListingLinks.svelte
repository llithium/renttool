<script lang="ts">
  import type { City } from '$lib/types';
  import type { HousingChoice } from '$lib/planning';
  import { jobTitle, type SavedJob } from '$lib/jobs';
  import { buildSearchLinks, type SearchLink } from '$lib/searchLinks';

  let {
    city,
    ceiling,
    housing,
    job = null
  }: {
    city: City;
    ceiling: number | null;
    housing: HousingChoice;
    /** A saved job this city is a commute to; Zillow then keeps to homes within its drive. */
    job?: SavedJob | null;
  } = $props();

  let links = $derived(buildSearchLinks(city, ceiling, housing, job));
  let commuteNote = $derived.by(() => {
    if (!job) return '';
    const title = jobTitle(job);
    const where = job.name || job.place ? `your ${title}` : title;
    return ` Zillow also keeps to homes within a ${job.maximum}-minute ${job.rushHour ? 'rush-hour' : 'off-peak'} drive of ${where}.`;
  });

  function linkText(link: SearchLink): string {
    return [
      link.providerName,
      link.capDescription,
      link.commuteDescription && job ? `${job.maximum} min to work` : undefined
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
