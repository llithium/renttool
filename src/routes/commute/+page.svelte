<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { rentPlanPresentation as plan } from '$lib/rentPlanPresentation.svelte';
  import { createSalaryField } from '$lib/salaryField.svelte';
  import {
    commuteFromSearch,
    normalizeCommuteSettings,
    writeCommuteSearch,
    type CommuteSettings
  } from '$lib/commute';
  import CommuteView from '$lib/components/postcard/CommuteView.svelte';
  import { sameJobLocation } from '$lib/jobs';

  const LAST_JOB_KEY = 'rent-tool-commute-search-v1';

  // The job and drive limit live in the link so a search can be bookmarked; the
  // last search is also kept in this browser for a plain visit to /commute.
  let hydrated = $state(false);
  let settings = $state<CommuteSettings>(
    commuteFromSearch(page.url.searchParams) ?? normalizeCommuteSettings(null)
  );
  let rushHourOn = $state(page.url.searchParams.get('traffic') !== 'none');
  let salaryTimer: ReturnType<typeof setTimeout> | undefined;

  function writeUrl() {
    const search = new URLSearchParams(location.search);
    if (plan.salary != null) search.set('salary', String(plan.salary));
    else search.delete('salary');
    writeCommuteSearch(search, settings);
    if (rushHourOn) search.delete('traffic');
    else search.set('traffic', 'none');
    const query = search.toString();
    replaceState(query ? `?${query}` : location.pathname, history.state ?? {});
  }

  const salary = createSalaryField((value) => {
    plan.setSalary(value);
    // On a saved job's search, the salary is that job's.
    const saved = plan.jobAt(settings.destination);
    if (saved && value != null) plan.updateJob(saved.id, { salary: value });
    clearTimeout(salaryTimer);
    salaryTimer = setTimeout(writeUrl, 350);
  });

  function change(next: CommuteSettings) {
    const previous = settings.destination;
    settings = normalizeCommuteSettings(next);
    const saved = plan.jobAt(settings.destination);
    if (saved && (!previous || !sameJobLocation(saved, previous))) {
      // Opening a saved job's address brings back its salary and drive settings.
      settings = { ...settings, maximum: saved.maximum };
      rushHourOn = saved.rushHour;
      plan.setSalary(saved.salary);
      salary.reseed(saved.salary);
    } else if (saved) {
      plan.updateJob(saved.id, { maximum: settings.maximum });
    }
    try {
      localStorage.setItem(LAST_JOB_KEY, JSON.stringify(settings));
    } catch {
      /* The link still carries the search. */
    }
    writeUrl();
  }

  onMount(() => {
    const hadUrlState = plan.hydrateFromSearch(page.url.searchParams);
    if (!hadUrlState) {
      const urlSalary = plan.salary;
      if (!plan.activeCity && !plan.comparisonNames.length) plan.restoreSession();
      if (urlSalary != null) plan.setSalary(urlSalary);
    }
    if (!commuteFromSearch(page.url.searchParams)) {
      try {
        const saved = normalizeCommuteSettings(
          JSON.parse(localStorage.getItem(LAST_JOB_KEY) ?? 'null')
        );
        if (saved.destination) change(saved);
      } catch {
        /* Start with a blank search. */
      }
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
  <CommuteView
    presentation={plan}
    {salary}
    {settings}
    onchange={change}
    {rushHourOn}
    ontraffic={(on) => {
      rushHourOn = on;
      const saved = plan.jobAt(settings.destination);
      if (saved) plan.updateJob(saved.id, { rushHour: on });
      writeUrl();
    }}
  />
</main>

<style>
  main {
    min-height: 100vh;
    outline: none;
  }
</style>
