<script lang="ts">
  import type { RentPlanPresentation } from '$lib/rentPlanPresentation.svelte';
  import { checkApartment, type ApartmentCosts } from '$lib/planning';
  import MonthlyAmountInput from '$lib/components/ui/MonthlyAmountInput.svelte';
  import { money } from '$lib/format';

  let { presentation }: { presentation: RentPlanPresentation } = $props();
  let costs = $state<ApartmentCosts>({
    rent: null,
    utilities: null,
    parking: null,
    fees: null,
    deposit: null,
    moving: null
  });
  let result = $derived(
    presentation.budget
      ? checkApartment(
          presentation.budget,
          presentation.options,
          costs,
          presentation.actualTakeHomeMonthly
        )
      : null
  );
  /** The other costs and the verdict wait until a number is entered. */
  let started = $derived(Object.values(costs).some((value) => value != null));
  let ceiling = $derived(presentation.rentTarget ?? 0);
  const fields = [
    { key: 'rent', label: 'Quoted monthly rent' },
    { key: 'utilities', label: 'Monthly utilities' },
    { key: 'parking', label: 'Monthly parking' },
    { key: 'fees', label: 'Other monthly fees' },
    { key: 'deposit', label: 'Security deposit' },
    { key: 'moving', label: 'Moving & other upfront costs' }
  ] as const;
</script>

<section
  id="apartment-check"
  tabindex="-1"
  class="pc-section scroll-mt-28"
  aria-labelledby="apartment-heading"
>
  <h2 id="apartment-heading" class="pc-h2">Check an actual apartment</h2>
  <p class="pc-lede">
    Found a place? Enter its rent to see whether it fits. This check stays separate from citywide
    rent estimates.
  </p>
  <div class="pc-panel p-5 md:p-7">
    {#if result && started}
      <dl data-apartment-glance class="mb-5" aria-label="Apartment cost summary">
        <div>
          <dt>Monthly housing</dt>
          <dd>{money(result.monthly)}<span>/mo</span></dd>
        </div>
        <div>
          <dt>Move-in cash</dt>
          <dd>{money(result.upfront)}</dd>
        </div>
      </dl>
    {/if}
    <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div data-apartment-fields class="grid gap-6">
        <fieldset class="min-w-0">
          <legend class={started ? 'mb-3 text-title' : 'sr-only'}>Monthly housing</legend>
          <div class="grid gap-4 min-[360px]:grid-cols-2">
            {#each fields.slice(0, started ? 4 : 1) as field (field.key)}
              <MonthlyAmountInput
                id={`apartment-${field.key}`}
                label={field.label}
                value={costs[field.key]}
                onchange={(value) => (costs = { ...costs, [field.key]: value })}
                placeholder={field.key === 'rent' ? 'Enter rent' : '0'}
              />
            {/each}
          </div>
          {#if started}
            <p class="mt-3 text-meta text-muted">
              Enter your share of each cost, and leave these out of your recurring expenses so they
              aren’t counted twice.
            </p>
          {/if}
        </fieldset>
        {#if started}<fieldset class="min-w-0 border-t border-line pt-4">
            <legend class="pr-3 text-title">One-time move-in costs</legend>
            <div class="grid gap-4 min-[360px]:grid-cols-2">
              {#each fields.slice(4) as field (field.key)}
                <MonthlyAmountInput
                  id={`apartment-${field.key}`}
                  label={field.label}
                  monthly={false}
                  value={costs[field.key]}
                  onchange={(value) => (costs = { ...costs, [field.key]: value })}
                  placeholder="0"
                />
              {/each}
            </div>
          </fieldset>{/if}
      </div>
      {#if result && started}
        <div class="rounded-xl bg-card-2 p-5" data-testid="apartment-result">
          <p
            class="font-semibold {result.withinCeiling && result.afterBuffer >= 0
              ? 'text-green'
              : 'text-red'}"
          >
            {#if !result.withinCeiling}
              {money(result.monthly - ceiling)}/mo above your {money(ceiling)} rent ceiling
            {:else if result.afterBuffer < 0}
              {money(-result.afterBuffer)}/mo short of your monthly {(presentation.options
                .monthlyBuffer ?? 0) > 0
                ? 'buffer'
                : 'budget'}
            {:else}
              Fits your rent ceiling and buffer
            {/if}
          </p>
          {#if !result.withinCeiling && result.afterBuffer < 0}
            <p class="mt-1 text-sm text-red">
              Also {money(-result.afterBuffer)}/mo short of your monthly {(presentation.options
                .monthlyBuffer ?? 0) > 0
                ? 'buffer'
                : 'budget'}.
            </p>
          {/if}
          <dl class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-1">
            <div>
              <dt class="text-meta text-muted">Total monthly housing</dt>
              <dd class="mt-1 text-3xl/tight font-semibold tabular-nums">
                {money(result.monthly)}<span class="text-sm font-normal text-muted">/mo</span>
              </dd>
            </div>
            <div>
              <dt class="text-meta text-muted">After housing, expenses &amp; savings</dt>
              <dd class="mt-1 text-data tabular-nums {result.available < 0 ? 'text-red' : ''}">
                {money(result.available)}
                {#if (presentation.options.monthlyBuffer ?? 0) > 0}
                  <p class="mt-1 text-meta text-muted">
                    {money(result.afterBuffer)} after your {money(
                      presentation.options.monthlyBuffer
                    )} buffer
                  </p>
                {/if}
              </dd>
            </div>
            <div class="border-line lg:border-t lg:pt-4">
              <dt class="text-meta text-muted">Estimated move-in cash</dt>
              <dd class="mt-1 text-3xl/tight font-semibold tabular-nums">
                {money(result.upfront)}
              </dd>
            </div>
          </dl>
          <p class="mt-3 text-meta text-muted">
            Move-in cash includes the first month’s housing costs, deposit, and entered upfront
            costs. Check payment timing with the property. Apartment inputs are temporary and aren’t
            saved in the page address.
          </p>
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  #apartment-check :global(input) {
    scroll-margin-block: 8rem 2rem;
  }

  [data-apartment-glance] {
    position: sticky;
    top: 0;
    z-index: 10;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
    padding: 0.875rem 1rem;
    border: 1px solid var(--line);
    border-radius: 0.875rem;
    background: var(--card-2);
    box-shadow: var(--elevation-card);
  }
  [data-apartment-glance] dt {
    color: var(--muted);
    font-size: 0.8125rem;
  }
  [data-apartment-glance] dd {
    margin-top: 0.25rem;
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: -0.04em;
    color: var(--accent);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  [data-apartment-glance] dd span {
    font-size: 0.75rem;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--muted);
  }
  @media (max-width: 639px) {
    [data-apartment-fields] :global(label) {
      min-height: 2.5em;
    }
  }
  @media (min-width: 1024px) {
    [data-apartment-glance] {
      display: none;
    }
  }
</style>
