<svelte:head>
  <title>Privacy · Renttool</title>
  <meta name="description" content="How Renttool handles the information used in your rent plan." />
</svelte:head>

<main id="main-content" class="mx-auto max-w-3xl px-4 pt-12 pb-20 md:px-6 md:pt-16 md:pb-24">
  <a class="text-sm font-semibold text-accent" href="/">← Back to Renttool</a>
  <h1 class="mt-8 text-headline">Privacy</h1>
  <div class="mt-8 max-w-[68ch] space-y-6 text-body text-muted">
    <p>
      Renttool does not require an account. Your selected cities and salary plan are stored in your
      browser and reflected in the page address so the plan can be restored or bookmarked. The page
      address includes the financial details shown there, such as salary, take-home pay, expenses,
      savings, buffer, and city expense overrides, so keep that in mind before sending it to anyone.
      Apartment-check inputs are temporary and stay out of the page address. Discovery filters are
      saved for this browser tab’s session.
    </p>
    <p>
      Requests for city and location data may include the city name or coordinates needed to return
      a result. Renttool does not sell personal information.
    </p>
    <p>
      Commute searches send your entered address to Photon through our server, and to the US Census
      Geocoder when Photon can't find a street address. Choosing a destination sends its coordinates
      and town-center coordinates to the routing provider (FOSSGIS by default), which may retain
      request logs. Your chosen destination and maximum drive time are saved in this browser, for
      each city and for Search by commute, so they carry between pages. On the city and compare
      pages they stay out of the page address. On the Search by commute page they are part of the
      page address so a search can be bookmarked, so anyone you send that link to sees the address.
      Use Clear in the commute controls to remove a saved destination, or clear browser storage to
      remove all commute settings.
    </p>
    <p>
      Most larger cities have a photo chosen ahead of time, which your browser loads from Unsplash
      or Wikimedia. For any other city or town shown on a page, your browser asks Wikipedia whether
      its article has a photo.
    </p>
    <p>
      City pages also ask Wikipedia for a short summary of the city. Both requests go straight from
      your browser and include the city and state name; nothing about your salary or plan is
      included.
    </p>
    <p>
      Clear your browser storage or remove the plan details from the page address to reset them.
    </p>
  </div>
</main>
