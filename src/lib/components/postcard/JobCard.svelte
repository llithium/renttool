<script lang="ts">
  import { money } from '$lib/format';
  import { jobTitle, type SavedJob } from '$lib/jobs';
  import type { AreaTown, JobAreaState, JobAreaSummary } from '$lib/jobArea.svelte';
  import { MAX_SALARY, parseSalaryInput, sanitizeSalaryInput, showSalaryDraft } from '$lib/salary';

  /**
   * The navy card that leads a saved job's rack: a sketch of the towns in reach,
   * the job's salary, and how the whole area reads against it.
   */
  let {
    job,
    area,
    towns,
    summary,
    rentWord,
    searchHref,
    onsalary,
    onremove,
    onretry
  }: {
    job: SavedJob;
    area: JobAreaState;
    towns: readonly AreaTown[];
    summary: JobAreaSummary;
    /** "1-bed", "2-bed" or "shared" */
    rentWord: string;
    searchHref: string;
    onsalary: (salary: number) => void;
    onremove: () => void;
    onretry: () => void;
  } = $props();

  const id = $props.id();
  let draft = $state<string | null>(null);
  let error = $state('');
  let shown = $derived(draft ?? job.salary.toLocaleString());

  let name = $derived(job.label.split(',')[0].trim());
  let where = $derived(job.place ?? job.label.split(',').slice(1, 3).join(',').trim());
  let rush = $derived(job.rushHour && area.rushHour != null);
  let checking = $derived(area.checking.length > 0);

  function input(event: Event) {
    const field = event.currentTarget as HTMLInputElement;
    const digits = sanitizeSalaryInput(field.value);
    const parsed = parseSalaryInput(digits);
    draft = digits ? Number.parseInt(digits, 10).toLocaleString() : '';
    showSalaryDraft(field, draft);
    error =
      !digits || parsed == null || parsed <= 0
        ? 'Enter a salary.'
        : parsed > MAX_SALARY
          ? 'Use $10,000,000 or less.'
          : '';
    if (!error && parsed != null) onsalary(parsed);
  }

  // A sketch map: the job at the centre, each town placed by its true bearing
  // and distance, shaded by how its rent reads against the job's salary.
  const W = 320;
  const H = 132;
  let dots = $derived.by(() => {
    const cos = Math.cos((job.lat * Math.PI) / 180);
    const placed = towns.map((town) => ({
      town,
      dx: (town.lng - job.lng) * 69.17 * cos,
      dy: (town.lat - job.lat) * 69
    }));
    const reach = Math.max(4, ...placed.map((dot) => Math.hypot(dot.dx, dot.dy)));
    const scale = (H / 2 - 8) / reach;
    return placed.map((dot) => ({
      ...dot,
      x: W / 2 + dot.dx * scale,
      y: H / 2 - dot.dy * scale
    }));
  });
  let bar = $derived(
    summary.total
      ? (['within', 'near', 'above', 'unknown'] as const)
          .map((fit) => ({ fit, share: (summary[fit] / summary.total) * 100 }))
          .filter((part) => part.share > 0)
      : []
  );
</script>

<article class="pc-card pc-job" aria-label={jobTitle(job)} data-testid="job-card">
  <div class="pc-job-front">
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Sketch of the ${summary.total} towns within ${job.maximum} minutes of the job`}
    >
      {#each [0.33, 0.66, 1] as ring (ring)}
        <circle
          cx={W / 2}
          cy={H / 2}
          r={(H / 2 - 8) * ring}
          fill="none"
          stroke="#22385a"
          stroke-width="1.5"
        />
      {/each}
      {#each dots as dot (dot.town.label)}
        {#if dot.town.reading.fit === 'above'}
          <rect
            x={dot.x - 4.5}
            y={dot.y - 4.5}
            width="9"
            height="9"
            fill="#aeb7c2"
            stroke="#17263b"
            stroke-width="1.5"
            transform={`rotate(45 ${dot.x} ${dot.y})`}
          />
        {:else if dot.town.reading.fit === 'unknown'}
          <circle cx={dot.x} cy={dot.y} r="3.5" fill="none" stroke="#8c9bb0" stroke-width="1.5" />
        {:else}
          <circle
            cx={dot.x}
            cy={dot.y}
            r="5.5"
            fill={dot.town.reading.fit === 'within' ? '#f4a6b4' : '#fff'}
            stroke="#17263b"
            stroke-width="2"
          />
        {/if}
      {/each}
      <g transform={`translate(${W / 2} ${H / 2})`}>
        <path
          d="M0 0 C-8 -11 -11 -15 -11 -20 A11 11 0 0 1 11 -20 C11 -15 8 -11 0 0Z"
          fill="#fff"
          stroke="#17263b"
          stroke-width="2"
        />
        <rect x="-4.5" y="-24" width="9" height="7" rx="1.5" fill="#17263b" />
      </g>
    </svg>
    <span class="pc-job-tag">The job</span>
    <div class="pc-job-band">
      <h3 class="pc-display">{name}</h3>
      <p>{where ? `${where} · ` : ''}{job.maximum} min{rush ? ' at rush hour' : ''}</p>
    </div>
  </div>
  <div class="pc-job-back">
    <label class="pc-job-salary" for={`${id}-salary`}>
      <span>Salary</span>
      <span class="pc-job-salary-input"
        >$<span class="pc-job-salary-fit" data-value={shown || '0'}
          ><input
            id={`${id}-salary`}
            type="text"
            inputmode="numeric"
            autocomplete="off"
            aria-label={`Salary for the ${jobTitle(job)}`}
            aria-invalid={error ? 'true' : undefined}
            value={shown}
            oninput={input}
            onblur={() => {
              if (!error) draft = null;
            }}
            onkeydown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          /></span
        ></span
      >
    </label>
    {#if error}<p class="pc-job-error" role="status">{error}</p>{/if}

    {#if area.status === 'error'}
      <p class="pc-job-note">{area.error}</p>
      <button type="button" class="pc-job-retry" onclick={onretry}>Try again</button>
    {:else if area.status === 'loading'}
      <p class="pc-job-note" aria-live="polite">Timing the drives around the job…</p>
    {:else}
      <p class="pc-job-count pc-display" data-testid="job-count">
        {summary.total}
        <span>{summary.total === 1 ? 'town' : 'towns'} within {job.maximum} min</span>
      </p>
      {#if bar.length}
        <div class="pc-job-bar" aria-hidden="true">
          {#each bar as part (part.fit)}<i data-fit={part.fit} style:width={`${part.share}%`}
            ></i>{/each}
        </div>
      {/if}
      <p class="pc-job-tally">
        {summary.within} fit · {summary.near} tight · {summary.above} over{summary.unknown
          ? ` · ${summary.unknown} ${checking ? 'checking' : 'no estimate'}`
          : ''}
      </p>
      <dl>
        <div>
          <dt>Typical {rentWord} in reach</dt>
          <dd>{money(summary.medianRent)}</dd>
        </div>
        <div>
          <dt>Cheapest that fits</dt>
          <dd>
            {summary.cheapestFit
              ? `${summary.cheapestFit.city} ${money(summary.cheapestFit.rent)}`
              : 'None'}
          </dd>
        </div>
        <div>
          <dt>Quickest that fits</dt>
          <dd>
            {summary.quickestFit
              ? `${summary.quickestFit.city}, ${summary.quickestFit.minutes} min`
              : 'None'}
          </dd>
        </div>
      </dl>
    {/if}
    <div class="pc-job-acts">
      <a href={searchHref}>Pick towns</a>
      <button type="button" onclick={onremove} aria-label={`Remove the ${jobTitle(job)}`}
        >Remove job</button
      >
    </div>
  </div>
</article>

<style>
  .pc-job {
    display: flex;
    min-width: 0;
    flex-direction: column;
    overflow: hidden;
    background: var(--navy);
    color: #fff;
  }
  .pc-job-front {
    position: relative;
    height: 11.875rem;
    overflow: hidden;
  }
  .pc-job-front svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 8.25rem;
    background: var(--navy);
  }
  .pc-job-tag {
    position: absolute;
    top: 0.75rem;
    left: 0.75rem;
    padding: 0.375rem 0.625rem;
    border-radius: 999px;
    background: var(--pink);
    color: var(--navy);
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .pc-job-band {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    padding: 0.75rem 1rem 0.625rem;
  }
  .pc-job-band h3 {
    overflow: hidden;
    margin: 0;
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pc-job-band p {
    margin: 0.25rem 0 0;
    color: #c8d3e0;
    font-size: 0.75rem;
  }
  .pc-job-back {
    display: flex;
    flex: 1;
    flex-direction: column;
    padding: 1.125rem 1.125rem 1rem;
  }
  .pc-job-salary {
    display: flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0 0.875rem;
    border-radius: 999px;
    background: #22385a;
    color: #c8d3e0;
    font-size: 0.875rem;
  }
  .pc-job-salary:focus-within {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
  .pc-job-salary-input {
    display: inline-flex;
    align-items: baseline;
    color: #fff;
    font-size: 1rem;
    font-weight: 700;
  }
  /* The input sits on a hidden copy of its own value, so it is as wide as
     the number in every browser and the $ stays right beside it. */
  .pc-job-salary-fit {
    position: relative;
    display: inline-block;
  }
  .pc-job-salary-fit::after {
    content: attr(data-value);
    display: inline-block;
    min-width: 1ch;
    visibility: hidden;
    white-space: pre;
  }
  .pc-job-salary-fit::after,
  .pc-job-salary input {
    font: inherit;
    font-variant-numeric: tabular-nums;
  }
  .pc-job-salary input {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: #fff;
    text-align: right;
    outline: none;
  }
  .pc-job-error {
    margin: 0.5rem 0 0;
    color: var(--pink);
    font-size: 0.8125rem;
  }
  .pc-job-note {
    margin: 1.25rem 0 0;
    color: #c8d3e0;
    font-size: 0.9375rem;
  }
  .pc-job-retry {
    align-self: flex-start;
    min-height: 2.75rem;
    margin-top: 0.75rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 999px;
    background: var(--pink);
    color: var(--navy);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  .pc-job-count {
    margin: 1.125rem 0 0;
    font-size: 2.75rem;
    font-weight: 800;
    line-height: 1;
  }
  .pc-job-count span {
    font-family: var(--font-sans);
    font-size: 0.9375rem;
    font-weight: 500;
  }
  .pc-job-bar {
    display: flex;
    height: 0.875rem;
    margin-top: 0.625rem;
    overflow: hidden;
    border: 1.5px solid #fff;
    border-radius: 999px;
  }
  .pc-job-bar i {
    display: block;
  }
  .pc-job-bar [data-fit='within'] {
    background: var(--pink);
  }
  .pc-job-bar [data-fit='near'] {
    background: #fff;
  }
  .pc-job-bar [data-fit='above'] {
    background: #aeb7c2;
  }
  .pc-job-bar [data-fit='unknown'] {
    background: #3b5578;
  }
  .pc-job-tally {
    margin: 0.375rem 0 0;
    color: #c8d3e0;
    font-size: 0.8125rem;
  }
  dl {
    display: grid;
    gap: 0.625rem;
    margin: 1rem 0 0;
    padding-top: 0.875rem;
    border-top: 1.5px solid #3b5578;
    font-size: 0.875rem;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
  }
  dt {
    color: #c8d3e0;
  }
  dd {
    margin: 0;
    font-weight: 600;
    text-align: right;
  }
  .pc-job-acts {
    display: flex;
    gap: 0.5rem;
    margin-top: auto;
    padding-top: 0.875rem;
  }
  .pc-job-acts a,
  .pc-job-acts button {
    display: inline-flex;
    min-height: 2.75rem;
    flex: 1;
    align-items: center;
    justify-content: center;
    border: 1.5px solid #3b5578;
    border-radius: 999px;
    background: transparent;
    color: #fff;
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .pc-job-acts a {
    border-color: var(--pink);
    background: var(--pink);
    color: var(--navy);
  }
  .pc-job-acts button:hover {
    border-color: #fff;
  }
</style>
