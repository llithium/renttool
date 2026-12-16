<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { rentPlanPresentation as plan } from '$lib/rentPlanPresentation.svelte';
  import { createSalaryField } from '$lib/salaryField.svelte';
  import { normalizeCommuteSettings, type CommuteSettings } from '$lib/commute';
  import CommuteView from '$lib/components/postcard/CommuteView.svelte';

  const LAST_JOB_KEY = 'rent-tool-commute-search-v1';

  // Like the city page's commute filter, the job address stays in this browser
  // and out of the page address, so a shared link never carries where someone works.
  let hydrated = $state(false);
  let settings = $state<CommuteSettings>(normalizeCommuteSettings(null));
  let salaryTimer: ReturnType<typeof setTimeout> | undefined;

  function writeUrl() {
    const search = new URLSearchParams(location.search);
    if (plan.salary != null) search.set('salary', String(plan.salary));
    else search.delete('salary');
    const query = search.toString();
    replaceState(query ? `?${query}` : location.pathname, history.state ?? {});
  }

  const salary = createSalaryField((value) => {
    plan.setSalary(value);
    clearTimeout(salaryTimer);
    salaryTimer = setTimeout(writeUrl, 350);
  });

  function change(next: CommuteSettings) {
    settings = normalizeCommuteSettings(next);
    try {
      localStorage.setItem(LAST_JOB_KEY, JSON.stringify(settings));
    } catch {
      /* The search still works for this visit. */
    }
  }

  onMount(() => {
    const hadUrlState = plan.hydrateFromSearch(page.url.searchParams);
    if (!hadUrlState) {
      const urlSalary = plan.salary;
      if (!plan.activeCity && !plan.comparisonNames.length) plan.restoreSession();
      if (urlSalary != null) plan.setSalary(urlSalary);
    }
    try {
      settings = normalizeCommuteSettings(JSON.parse(localStorage.getItem(LAST_JOB_KEY) ?? 'null'));
    } catch {
      /* Start with a blank search. */
    }
    salary.reseed(plan.salary);
    hydrated = true;
    return () => {
      clearTimeout(salaryTimer);
      plan.flushPersistence();
    };
  });
</script>

<svelte:head>
  <title>Search by commute · Renttool</title>
  <meta
    name="description"
    content="Put in a job address and see the towns within an easy drive, the rent in each, and whether it fits your salary."
  />
  <meta property="og:title" content="Search by commute · Renttool" />
  <meta
    property="og:description"
    content="Every town within a 15 to 90 minute drive of the job, with its rent read against your offer."
  />
  <meta property="og:type" content="website" />
  <meta property="og:image" content="/renttool-icon.png" />
</svelte:head>

<main id="main-content" tabindex="-1" data-hydrated={hydrated ? 'true' : 'false'}>
  <CommuteView presentation={plan} {salary} {settings} onchange={change} />
</main>

<style>
  main {
    min-height: 100vh;
    outline: none;
  }
</style>
