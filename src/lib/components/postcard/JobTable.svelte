<script lang="ts">
  import { computeBudget } from '$lib/budget';
  import { money } from '$lib/format';
  import { jobTitle } from '$lib/jobs';
  import { shortName } from '$lib/compare/brief';
  import { bestMember, type JobView } from '$lib/jobArea.svelte';
  import { rentCeiling, type PlanningOptions } from '$lib/planning';

  /** The whole area around each job, side by side, with the best value marked. */
  let {
    groups,
    rentWord,
    options
  }: { groups: readonly JobView[]; rentWord: string; options: PlanningOptions } = $props();

  type Better = 'high' | 'low' | null;
  interface Row {
    label: string;
    better: Better;
    cells: { text: string; value: number | null }[];
  }

  let rows = $derived.by((): Row[] => {
    const ready = (group: JobView) => group.area.status === 'ready';
    const pending = (group: JobView) => (group.area.status === 'loading' ? '…' : '—');
    return [
      {
        label: 'Salary (yearly)',
        better: 'high',
        cells: groups.map((group) => ({ text: money(group.job.salary), value: group.job.salary }))
      },
      {
        label: 'Rent ceiling',
        better: 'high',
        cells: groups.map((group) => {
          const ceiling = rentCeiling(computeBudget(group.job.salary), options);
          return { text: money(ceiling), value: ceiling };
        })
      },
      {
        label: 'Towns in reach',
        better: 'high',
        cells: groups.map((group) =>
          ready(group)
            ? {
                text: `${group.summary.total} within ${group.job.maximum} min`,
                value: group.summary.total
              }
            : { text: pending(group), value: null }
        )
      },
      {
        label: 'Towns that fit',
        better: 'high',
        cells: groups.map((group) =>
          ready(group)
            ? { text: String(group.summary.within), value: group.summary.within }
            : { text: pending(group), value: null }
        )
      },
      {
        label: `Typical ${rentWord} in reach`,
        better: 'low',
        cells: groups.map((group) =>
          ready(group) && group.summary.medianRent != null
            ? { text: money(group.summary.medianRent), value: group.summary.medianRent }
            : { text: pending(group), value: null }
        )
      },
      {
        label: 'Cheapest that fits',
        better: 'low',
        cells: groups.map((group) => {
          const town = group.summary.cheapestFit;
          return town?.rent != null
            ? { text: `${money(town.rent)} ${town.city}`, value: town.rent }
            : { text: ready(group) ? 'None' : pending(group), value: null };
        })
      },
      {
        label: 'Rush hour adds',
        better: null,
        cells: groups.map((group) => ({
          text: !group.job.rushHour
            ? 'Not counted'
            : group.area.rushHour
              ? `${Math.round((group.area.rushHour.factor - 1) * 100)}%`
              : ready(group)
                ? 'No data'
                : pending(group),
          value: null
        }))
      },
      {
        label: 'Best town you picked',
        better: null,
        cells: groups.map((group) => {
          const best = bestMember(group);
          return {
            text: best
              ? `${shortName(best.view.city.name)}${best.town ? `, ${best.town.minutes} min` : ''}`
              : 'None yet',
            value: null
          };
        })
      },
      {
        label: 'Left after rent there',
        better: 'high',
        cells: groups.map((group) => {
          const value = bestMember(group)?.view.metrics.after.number ?? null;
          return { text: value == null ? '—' : money(value), value };
        })
      }
    ];
  });

  function isBest(row: Row, value: number | null): boolean {
    if (groups.length < 2 || row.better == null || value == null) return false;
    const values = row.cells.map((cell) => cell.value).filter((item) => item != null);
    if (values.length < 2) return false;
    const target = row.better === 'high' ? Math.max(...values) : Math.min(...values);
    return value === target && values.filter((item) => item === target).length < values.length;
  }
</script>

<section class="pc-section" aria-labelledby="job-table-heading">
  <h2 id="job-table-heading" class="pc-h2">
    {groups.length > 1 ? 'Job against job' : 'Around the job'}
  </h2>
  <p class="pc-lede">
    The whole area each job's drive reaches, and the best of the towns you picked.{groups.length > 1
      ? ' The better value in each row is marked.'
      : ''}
  </p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="pc-panel pc-jt"
    role="region"
    aria-label="Job against job"
    tabindex="0"
    data-testid="job-table"
  >
    <table>
      <thead>
        <tr>
          <th scope="col">Per month unless noted</th>
          {#each groups as group (group.job.id)}<th scope="col">{jobTitle(group.job)}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.label)}
          <tr>
            <th scope="row">{row.label}</th>
            {#each row.cells as cell, index (index)}
              <td
                >{#if isBest(row, cell.value)}<span class="pc-best">{cell.text}</span><span
                    class="sr-only"
                  >
                    (best)</span
                  >{:else}{cell.text}{/if}</td
              >
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  .pc-jt {
    /* Holds the hidden "best" notes, which would otherwise widen the page. */
    position: relative;
    padding: 0.5rem 0.75rem;
    overflow-x: auto;
  }
  table {
    width: 100%;
    min-width: 36rem;
    border-collapse: collapse;
    font-size: 0.9375rem;
  }
  th,
  td {
    padding: 0.8125rem 1rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  tbody tr:last-child th,
  tbody tr:last-child td {
    border-bottom: 0;
  }
  th:first-child {
    color: var(--muted);
    font-weight: 400;
    text-align: left;
  }
  thead th {
    border-bottom: 1.5px solid var(--navy);
    color: var(--navy);
    font-weight: 700;
  }
  .pc-best {
    background: linear-gradient(transparent 62%, var(--pink) 62%);
    font-weight: 700;
  }
  thead th:first-child {
    font-size: 0.8125rem;
    font-weight: 500;
  }
</style>
