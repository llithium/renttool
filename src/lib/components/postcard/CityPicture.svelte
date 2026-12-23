<script lang="ts">
  import { cityPhoto, requestCityPhoto } from '$lib/cityPhoto.svelte';
  import { cityImageSrcset } from '$lib/data/city-images';
  import { ridgePaths } from '$lib/postcard';

  /**
   * A city's photo on its own, or its ridgeline when there isn't one. It carries
   * no credit, so use it only where the city's full card, with credit, is on the page.
   */
  let {
    city,
    sizes
  }: {
    city: { name: string; city: string; state: string; lat?: number; lng?: number };
    sizes: string;
  } = $props();

  let image = $derived(cityPhoto(city));
  $effect(() => void requestCityPhoto(city));
  let failed = $state<string | null>(null);
  let fullSizeOnly = $state<string | null>(null);
  let ridges = $derived(ridgePaths(city.name, 560, 640));

  // A smaller size can be missing when the photo itself is fine.
  function photoFailed() {
    if (!image) return;
    if (fullSizeOnly !== image.url && cityImageSrcset(image, true)) fullSizeOnly = image.url;
    else failed = image.url;
  }
</script>

{#if image && failed !== image.url}
  <img
    src={image.url}
    srcset={fullSizeOnly === image.url ? undefined : cityImageSrcset(image, true)}
    {sizes}
    alt=""
    draggable="false"
    decoding="async"
    style:object-position={image.focusY == null ? undefined : `50% ${image.focusY}%`}
    onerror={photoFailed}
  />
{:else}
  <svg viewBox="0 0 560 640" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <rect width="560" height="640" fill="var(--navy-2)" />
    <path d={ridges[0]} fill="var(--navy-3)" />
    <path d={ridges[1]} fill="#3b5578" />
  </svg>
{/if}

<style>
  img,
  svg {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
