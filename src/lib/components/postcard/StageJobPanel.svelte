<script lang="ts" module>
  import type { RentReading } from '$lib/postcard';

  /** One town on a job's list: picked for it, or close enough to consider. */
  export interface JobTownRow {
    readonly label: string;
    readonly city: string;
    readonly state: string;
    readonly lat: number | null;
    readonly lng: number | null;
    readonly minutes: number | null;
    readonly rent: number | null;
    readonly left: number | null;
    readonly reading: RentReading;
    readonly picked: boolean;
  }
</script>

<script lang="ts">
  import type { SavedJob } from '$lib/jobs';
  import { jobTitle } from '$lib/jobs';
  import type { JobAreaState } from '$lib/jobArea.svelte';
  import { money } from '$lib/format';
  import Stamp from './Stamp.svelte';

  let {
    job,
    rows,
    total,
    area,
    hasCosts,
    hover,
    searchHref,
    compareHref,
    ontoggle,
    onhover,
    onretry,
    onremove
  }: {
    job: SavedJob;
    rows: readonly JobTownRow[];
    /** Every town in reach, of which `rows` is the most promising part. */
    total: number;
    area: JobAreaState;
    hasCosts: boolean;
    hover: string | null;
    searchHref: string;
    compareHref: string;
    ontoggle: (row: JobTownRow) => void;
    onhover: (label: string | null) => void;
    onretry: () => void;
    onremove: () => void;
  } = $props();
</script>

<article class="pc-stage-job" data-testid="stage-job">
  <h2 class="pc-display">{jobTitle(job)}</h2>
  <p class="pc-stage-where">{job.label.split(',')[0]}, {money(job.salary)} a year</p>
  <p class="pc-stage-by">
    Left each month after {hasCosts ? 'rent and your costs' : 'rent'}. Tick the towns you like.
  </p>
  <ul>
    {#each rows as row (row.label)}
      <li
        data-hot={hover === row.label}
        data-loose={!row.picked}
        onpointerenter={() => onhover(row.label)}
        onpointerleave={() => onhover(null)}
      >
        <label>
          <input type="checkbox" checked={row.picked} onchange={() => ontoggle(row)} />
          <Stamp
            size={42}
            fit={row.reading.fit}
            share={row.reading.share}
            label=""
            description={row.reading.shortVerdict}
          />
          <span class="pc-stage-town">
            <b>{row.city}</b>
            <small>
              {row.minutes != null ? `${Math.round(row.minutes)} min drive` : row.state}{row.rent !=
              null
                ? `, ${money(row.rent)} rent`
                : ''}
            </small>
          </span>
          <strong class="pc-display">{row.left != null ? money(row.left) : '—'}</strong>
        </label>
      </li>
    {/each}
  </ul>
  {#if area.status === 'loading'}
    <p class="pc-stage-state" role="status">Timing drives to towns around this job…</p>
  {:else if area.status === 'error'}
    <p class="pc-stage-state" role="status">
      {area.error}
      <button type="button" class="pc-stage-link" onclick={onretry}>Try again</button>
    </p>
  {:else if !rows.length}
    <p class="pc-stage-state">No towns within {job.maximum} minutes of this job.</p>
  {/if}
  <div class="pc-stage-acts">
    <a class="pc-btn" href={searchHref}
      >{total > rows.length ? `See all ${total} towns` : 'Open its search'}</a
    >
    {#if rows.some((row) => row.picked)}<a class="pc-btn" href={compareHref}>Compare</a>{/if}
    <button
      type="button"
      class="pc-stage-link"
      aria-label={`Remove ${jobTitle(job)}`}
      onclick={onremove}>Remove</button
    >
  </div>
</article>

<style>
  .pc-stage-job {
    border-radius: 8px;
    padding: 1.375rem 0 0;
    background: #fff;
    color: var(--navy);
  }
  h2 {
    margin: 0;
    padding: 0 4.25rem 0 1.25rem;
    font-size: 2rem;
    font-weight: 800;
    line-height: 1;
    overflow-wrap: anywhere;
  }
  .pc-stage-where {
    margin: 0;
    padding: 0.375rem 1.25rem 0;
    font-size: 0.9375rem;
  }
  .pc-stage-by {
    margin: 0;
    padding: 0.375rem 1.25rem 0.625rem;
    color: var(--muted);
    font-size: 0.875rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-top: 1px solid var(--line);
  }
  li[data-hot='true'] {
    background: var(--pink-soft);
  }
  li label {
    display: grid;
    grid-template-columns: 1.375rem 42px minmax(0, 1fr) auto;
    gap: 0.75rem;
    align-items: center;
    padding: 0.4375rem 1.25rem;
    cursor: pointer;
  }
  input {
    width: 1.375rem;
    height: 1.375rem;
    margin: 0;
    accent-color: var(--navy);
  }
  .pc-stage-town b,
  .pc-stage-town small {
    display: block;
    line-height: 1.25;
  }
  li[data-loose='true'] .pc-stage-town b {
    font-weight: 500;
  }
  small {
    color: var(--muted);
    font-size: 0.8125rem;
  }
  strong {
    font-size: 1.375rem;
    font-weight: 800;
  }
  li[data-loose='true'] strong {
    font-weight: 600;
  }
  .pc-stage-state {
    margin: 0;
    padding: 0.75rem 1.25rem;
    border-top: 1px solid var(--line);
    color: var(--muted);
    font-size: 0.875rem;
  }
  .pc-stage-acts {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.875rem 1.25rem;
    border-top: 1px solid var(--line);
    background: #fff;
  }
  .pc-stage-link {
    min-height: 2.75rem;
    padding: 0 0.375rem;
    border: 0;
    background: none;
    color: var(--navy);
    font-size: 0.875rem;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
  }
</style>
