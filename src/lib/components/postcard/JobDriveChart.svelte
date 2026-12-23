<script lang="ts">
  import { money } from '$lib/format';
  import { jobTitle } from '$lib/jobs';
  import { shortName } from '$lib/compare/brief';
  import type { JobView } from '$lib/jobArea.svelte';

  /**
   * Every picked town on one chart: up is more left each month after rent,
   * right is a longer drive to that town's job.
   */
  let { groups }: { groups: readonly JobView[] } = $props();

  const W = 1000;
  const H = 360;
  const LEFT = 78;
  const RIGHT = 190;
  const TOP = 24;
  const BOTTOM = 48;
  const SHAPES = ['circle', 'square', 'diamond'] as const;

  let points = $derived(
    groups.flatMap((group) =>
      group.members.flatMap((member) => {
        const left = member.view.metrics.after.number;
        if (member.town == null || left == null) return [];
        return [
          {
            name: shortName(member.view.city.name),
            job: jobTitle(group.job),
            shape: SHAPES[group.index % SHAPES.length],
            minutes: member.town.minutes,
            left
          }
        ];
      })
    )
  );
  let longest = $derived(Math.max(15, ...groups.map((group) => group.job.maximum)));
  let range = $derived.by(() => {
    const values = points.map((point) => point.left);
    const step = 100;
    const low = Math.floor((Math.min(...values) - 50) / step) * step;
    const high = Math.ceil((Math.max(...values) + 50) / step) * step;
    return { low, high, step: Math.max(step, Math.ceil((high - low) / 4 / step) * step) };
  });
  const x = (minutes: number) => LEFT + (minutes / longest) * (W - LEFT - RIGHT);
  const y = (value: number) =>
    TOP + ((range.high - value) / (range.high - range.low || 1)) * (H - TOP - BOTTOM);
  let gridValues = $derived.by(() => {
    const values: number[] = [];
    for (let value = range.low; value <= range.high; value += range.step) values.push(value);
    return values;
  });
  let ticks = $derived(
    Array.from({ length: Math.floor(longest / 15) + 1 }, (_, index) => index * 15)
  );
</script>

{#if points.length >= 2}
  <section class="pc-section" aria-labelledby="drive-chart-heading">
    <h2 id="drive-chart-heading" class="pc-h2">Money left against the drive</h2>
    <p class="pc-lede">
      Every town you picked for a job. Higher leaves more each month after rent; further right is a
      longer drive to that town's job.
    </p>
    <!-- Scrollable on phones, so keyboard users need to reach it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="pc-panel pc-jdc"
      role="region"
      aria-labelledby="drive-chart-heading"
      tabindex="0"
      data-testid="drive-chart"
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="drive-chart-desc">
        <desc id="drive-chart-desc"
          >{points
            .map(
              (point) =>
                `${point.name} (${point.job}): ${money(point.left)} left, ${point.minutes} minute drive`
            )
            .join('; ')}</desc
        >
        {#each gridValues as value (value)}
          <line x1={LEFT} x2={W - RIGHT} y1={y(value)} y2={y(value)} class="pc-jdc-grid" />
          <text x={LEFT - 10} y={y(value) + 4} text-anchor="end" class="pc-jdc-axis"
            >{money(value)}</text
          >
        {/each}
        {#each ticks as minutes (minutes)}
          <text x={x(minutes)} y={H - 16} text-anchor="middle" class="pc-jdc-axis"
            >{minutes} min</text
          >
        {/each}
        {#each points as point (point.name)}
          {@const px = x(point.minutes)}
          {@const py = y(point.left)}
          {#if point.shape === 'circle'}
            <circle cx={px} cy={py} r="10" class="pc-jdc-mark" data-shape="circle" />
          {:else if point.shape === 'square'}
            <rect
              x={px - 9}
              y={py - 9}
              width="18"
              height="18"
              rx="3"
              class="pc-jdc-mark"
              data-shape="square"
            />
          {:else}
            <rect
              x={px - 8}
              y={py - 8}
              width="16"
              height="16"
              class="pc-jdc-mark"
              data-shape="diamond"
              transform={`rotate(45 ${px} ${py})`}
            />
          {/if}
          <text x={px + 16} y={py + 5} class="pc-jdc-label">{point.name} · {money(point.left)}</text
          >
        {/each}
      </svg>
      <p class="pc-legend">
        {#each groups as group (group.job.id)}
          <span
            ><i class="pc-jdc-key" data-shape={SHAPES[group.index % SHAPES.length]}></i>{jobTitle(
              group.job
            )}, {money(group.job.salary)}</span
          >
        {/each}
      </p>
    </div>
  </section>
{/if}

<style>
  .pc-jdc {
    padding: 1.75rem;
    overflow-x: auto;
  }
  .pc-jdc svg {
    display: block;
    width: 100%;
    min-width: 40rem;
    height: auto;
    font-family: var(--font-sans);
  }
  .pc-jdc-grid {
    stroke: var(--line);
    stroke-width: 1.5;
  }
  .pc-jdc-axis {
    fill: var(--muted);
    font-size: 13px;
  }
  .pc-jdc-label {
    fill: var(--navy);
    font-size: 14px;
    font-weight: 600;
  }
  .pc-jdc-mark {
    stroke: var(--navy);
    stroke-width: 3;
  }
  .pc-jdc-mark[data-shape='circle'] {
    fill: var(--pink);
  }
  .pc-jdc-mark[data-shape='square'] {
    fill: var(--navy);
    stroke: none;
  }
  .pc-jdc-mark[data-shape='diamond'] {
    fill: #fff;
  }
  .pc-jdc-key {
    display: inline-block;
    width: 14px;
    height: 14px;
    margin-right: 0.375rem;
    border: 3px solid var(--navy);
    vertical-align: -2px;
  }
  .pc-jdc-key[data-shape='circle'] {
    border-radius: 50%;
    background: var(--pink);
  }
  .pc-jdc-key[data-shape='square'] {
    border-radius: 3px;
    background: var(--navy);
  }
  .pc-jdc-key[data-shape='diamond'] {
    width: 12px;
    height: 12px;
    background: #fff;
    transform: rotate(45deg);
  }
</style>
