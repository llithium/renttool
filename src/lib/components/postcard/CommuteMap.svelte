<script lang="ts">
  import 'leaflet/dist/leaflet.css';
  import { onMount } from 'svelte';
  import type { Map as LMap, LayerGroup, Marker } from 'leaflet';
  import type { CommuteDestination } from '$lib/commute';
  import type { MarkerState } from '$lib/map/markers';

  export interface CommuteMapTown {
    label: string;
    city: string;
    lat: number;
    lng: number;
    minutes: number;
    state: MarkerState;
    rentText: string;
    status: string;
  }

  /**
   * The job pin with every reachable town around it, each coloured like the
   * stamp (pink fits, white tight, slate over). Clicking a town opens it.
   */
  let {
    job,
    towns,
    onselect
  }: {
    job: CommuteDestination | null;
    towns: CommuteMapTown[];
    onselect: (label: string) => void;
  } = $props();

  let el: HTMLDivElement;
  let map: LMap | undefined;
  let layer: LayerGroup | undefined;
  let L: typeof import('leaflet');
  let ready = $state(false);
  let disposed = false;
  let framedKey = '';
  let jobMarker: Marker | undefined;
  let jobKey = '';
  const markers = new Map<string, { marker: Marker; shown: string }>();

  function townHtml(town: CommuteMapTown) {
    const root = document.createElement('span');
    root.className = 'pc-cmap-pin';
    const dot = document.createElement('i');
    dot.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'pc-cmap-label';
    label.setAttribute('aria-hidden', 'true');
    const name = document.createElement('b');
    name.textContent = town.city;
    const detail = document.createElement('span');
    detail.className = 'pc-cmap-detail';
    label.append(name, detail);
    root.append(dot, label);
    return root;
  }

  function createMarker(town: CommuteMapTown, target: LayerGroup) {
    const marker = L.marker([town.lat, town.lng], {
      icon: L.divIcon({
        className: 'pc-cmap-icon',
        html: townHtml(town),
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      }),
      keyboard: true,
      riseOnHover: true
    });
    marker.on('click', () => onselect(town.label));
    marker.addTo(target);
    const element = marker.getElement();
    element?.setAttribute('role', 'button');
    element?.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === ' ') {
        event.preventDefault();
        onselect(town.label);
      }
    });
    return marker;
  }

  /** Write what a pin says onto its element, which stays put while rents arrive. */
  function present(town: CommuteMapTown, marker: Marker) {
    const element = marker.getElement();
    if (!element) return;
    element.querySelector('.pc-cmap-pin')?.setAttribute('data-state', town.state);
    const detail = element.querySelector('.pc-cmap-detail');
    if (detail)
      detail.textContent = `${town.minutes} min${town.rentText ? ` · ${town.rentText}` : ''}`;
    element.setAttribute('title', `${town.label}, ${town.minutes} minute drive, ${town.status}`);
    element.setAttribute(
      'aria-label',
      `${town.label}: ${town.minutes} minute drive${town.rentText ? `, ${town.rentText}` : ''}, ${town.status}`
    );
  }

  function drawJob(target: LayerGroup) {
    const key = job ? `${job.lat},${job.lng},${job.label}` : '';
    if (key === jobKey) return;
    jobKey = key;
    jobMarker?.remove();
    jobMarker = undefined;
    if (job) {
      jobMarker = L.marker([job.lat, job.lng], {
        title: `Job: ${job.label}`,
        alt: `Job: ${job.label}`,
        zIndexOffset: 2000,
        keyboard: false,
        icon: L.divIcon({
          className: 'pc-cmap-job',
          html: '<svg aria-hidden="true" viewBox="0 0 36 44" width="36" height="44"><path d="M18 43S2 27 2 17a16 16 0 0 1 32 0c0 10-16 26-16 26Z" fill="#17263B" stroke="#fff" stroke-width="2.5"/><rect x="10.5" y="12" width="15" height="10.5" rx="2" fill="#F4A6B4"/><path d="M14.5 12v-2a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v2" fill="none" stroke="#F4A6B4" stroke-width="2"/></svg>',
          iconSize: [36, 44],
          iconAnchor: [18, 43]
        })
      }).addTo(target);
    }
  }

  function draw() {
    if (!ready || !map || !layer) return;
    const points: [number, number][] = towns.map((town) => [town.lat, town.lng]);
    if (job) points.push([job.lat, job.lng]);
    const labels = new Set(towns.map((town) => town.label));
    for (const [label, { marker }] of markers) {
      if (labels.has(label)) continue;
      marker.remove();
      markers.delete(label);
    }
    for (const town of towns) {
      let entry = markers.get(town.label);
      if (!entry) {
        entry = { marker: createMarker(town, layer), shown: '' };
        markers.set(town.label, entry);
      }
      const shown = [town.lat, town.lng, town.minutes, town.state, town.rentText].join('|');
      if (entry.shown === shown) continue;
      entry.shown = shown;
      entry.marker.setLatLng([town.lat, town.lng]);
      present(town, entry.marker);
    }
    drawJob(layer);
    // Reframe only when the job or the set of towns changes, not when rents arrive.
    const key = `${job?.lat},${job?.lng}|${towns.map((town) => town.label).join(';')}`;
    if (key === framedKey) return;
    framedKey = key;
    if (points.length > 1)
      map.fitBounds(points, { padding: [36, 36], maxZoom: 12, animate: false });
    else if (points.length === 1) map.setView(points[0], 11, { animate: false });
  }

  onMount(() => {
    const resizeObserver = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) map?.invalidateSize({ animate: false });
    });
    resizeObserver.observe(el);
    void import('leaflet')
      .then((leaflet) => {
        if (disposed) return;
        L = leaflet.default ?? leaflet;
        map = L.map(el, {
          scrollWheelZoom: false,
          attributionControl: true,
          zoomAnimation: false
        }).setView([39.5, -96], 4);
        const container = map.getContainer();
        container.addEventListener('focusin', () => map?.scrollWheelZoom.enable());
        container.addEventListener('focusout', (event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !container.contains(next)) map?.scrollWheelZoom.disable();
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          referrerPolicy: 'strict-origin-when-cross-origin',
          maxZoom: 19
        }).addTo(map);
        layer = L.layerGroup().addTo(map);
        ready = true;
      })
      .catch(() => {
        // The map is an enhancement; the town list works without it.
        ready = false;
      });
    return () => {
      disposed = true;
      resizeObserver.disconnect();
      map?.remove();
    };
  });

  $effect(() => {
    void ready;
    void job;
    void towns;
    draw();
  });
</script>

<div class="pc-cmap">
  <div
    bind:this={el}
    class="pc-cmap-canvas"
    role="region"
    aria-label="Map of towns within your drive, coloured by whether rent fits your ceiling"
    data-testid="commute-map"
  ></div>
</div>

<style>
  .pc-cmap {
    position: relative;
    min-height: 26rem;
    flex: 1;
    overflow: hidden;
    border-radius: 6px;
    background: #eef2f4;
  }
  .pc-cmap-canvas {
    position: absolute;
    inset: 0;
    background: #eef2f4;
    font: inherit;
  }
  .pc-cmap :global(.leaflet-tile-pane) {
    filter: grayscale(1) contrast(0.82) brightness(1.08);
  }
  .pc-cmap :global(.leaflet-control-attribution) {
    background: rgb(255 255 255 / 85%);
    color: var(--muted);
    font-size: 11px;
  }
  .pc-cmap :global(.leaflet-control-zoom a) {
    color: var(--navy);
  }
  .pc-cmap :global(.pc-cmap-icon),
  .pc-cmap :global(.pc-cmap-job) {
    border: 0;
    background: none;
  }
  .pc-cmap :global(.pc-cmap-icon:focus) {
    outline: none;
  }
  .pc-cmap :global(.pc-cmap-icon:focus-visible) {
    border-radius: 50%;
    outline: 3px solid var(--navy);
    outline-offset: 3px;
  }
  .pc-cmap :global(.pc-cmap-pin) {
    position: relative;
    display: block;
    width: 20px;
    height: 20px;
    cursor: pointer;
  }
  .pc-cmap :global(.pc-cmap-pin > i) {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 15px;
    height: 15px;
    box-sizing: border-box;
    border: 2.5px solid var(--navy);
    border-radius: 50%;
    background: var(--pink);
    transform: translate(-50%, -50%);
  }
  .pc-cmap :global(.pc-cmap-pin[data-state='near'] > i) {
    border-width: 4px;
    background: #fff;
  }
  .pc-cmap :global(.pc-cmap-pin[data-state='above'] > i) {
    width: 13px;
    height: 13px;
    border: 2px solid var(--slate-ink);
    border-radius: 2px;
    background: var(--slate);
    transform: translate(-50%, -50%) rotate(45deg);
  }
  .pc-cmap :global(.pc-cmap-pin[data-state='unknown'] > i),
  .pc-cmap :global(.pc-cmap-pin[data-state='checking'] > i) {
    width: 12px;
    height: 12px;
    border: 2px dashed var(--slate-ink);
    background: #fff;
  }
  .pc-cmap :global(.pc-cmap-pin[data-state='no-salary'] > i) {
    width: 12px;
    height: 12px;
    border: 2px solid var(--navy);
    background: #fff;
  }
  .pc-cmap :global(.pc-cmap-label) {
    position: absolute;
    top: 50%;
    left: 20px;
    display: none;
    transform: translateY(-50%);
    color: var(--navy);
    font-size: 12.5px;
    line-height: 1.15;
    white-space: nowrap;
    pointer-events: none;
    text-shadow:
      0 0 3px #fff,
      0 0 3px #fff,
      0 0 3px #fff,
      0 0 3px #fff;
  }
  .pc-cmap :global(.pc-cmap-label b) {
    display: block;
    font-weight: 600;
  }
  .pc-cmap :global(.pc-cmap-icon:hover .pc-cmap-label),
  .pc-cmap :global(.pc-cmap-icon:focus-visible .pc-cmap-label) {
    display: block;
  }
  @media (max-width: 600px) {
    .pc-cmap {
      min-height: 20rem;
    }
  }
</style>
