<script lang="ts">
  import { tick } from 'svelte';
  import { jobTitle, MAX_JOB_NAME_LENGTH, type SavedJob } from '$lib/jobs';

  /** A saved job's name with a Rename button that edits it in place. */
  let {
    job,
    heading = false,
    id,
    onrename
  }: {
    job: SavedJob;
    /** Show the name as the section's h2. */
    heading?: boolean;
    id?: string;
    /** A blank name goes back to the job's town. */
    onrename: (name: string | null) => void;
  } = $props();

  const inputId = $props.id();
  let editing = $state(false);
  let draft = $state('');
  let input = $state<HTMLInputElement>();
  let renameButton = $state<HTMLButtonElement>();

  async function start() {
    draft = job.name ?? jobTitle(job);
    editing = true;
    await tick();
    input?.select();
  }

  async function finish(save: boolean) {
    if (save) onrename(draft.trim() || null);
    editing = false;
    await tick();
    renameButton?.focus();
  }
</script>

{#if editing}
  <form
    class="pc-jn-form"
    onsubmit={(event) => {
      event.preventDefault();
      void finish(true);
    }}
  >
    <label class="sr-only" for={inputId}>Job name</label>
    <input
      id={inputId}
      bind:this={input}
      bind:value={draft}
      class:pc-display={heading}
      data-heading={heading ? 'true' : 'false'}
      maxlength={MAX_JOB_NAME_LENGTH}
      placeholder={jobTitle({ ...job, name: null })}
      autocomplete="off"
      onkeydown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          void finish(false);
        }
      }}
    />
    <button type="submit" class="pc-btn pc-btn-dark">Save</button>
    <button type="button" class="pc-btn pc-btn-quiet" onclick={() => finish(false)}>Cancel</button>
  </form>
{:else}
  <div class="pc-jn">
    {#if heading}
      <h2 {id} class="pc-h2">{jobTitle(job)}</h2>
    {:else}
      <strong {id}>{jobTitle(job)}</strong>
    {/if}
    <button
      type="button"
      class="pc-jn-rename"
      bind:this={renameButton}
      onclick={start}
      aria-label={`Rename the ${jobTitle(job)}`}>Rename</button
    >
  </div>
{/if}

<style>
  .pc-jn {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 1rem;
  }
  .pc-jn-rename {
    min-height: 2.75rem;
    padding: 0 0.25rem;
    border: 0;
    background: none;
    color: var(--navy);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }
  .pc-jn-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .pc-jn-form input {
    min-width: 0;
    flex: 1 1 14rem;
    max-width: 32rem;
    min-height: 2.75rem;
    padding: 0 0.75rem;
    border: 1.5px solid var(--navy);
    border-radius: 8px;
    background: var(--card);
    color: var(--navy);
    font: inherit;
    font-size: 1rem;
  }
  .pc-jn-form input[data-heading='true'] {
    font-size: 1.75rem;
    font-weight: 700;
  }
</style>
