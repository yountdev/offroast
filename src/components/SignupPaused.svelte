<script lang="ts">
  import { onMount } from "svelte";
  import { resumesAt, resumesIn } from "../lib/resumes";

  interface Props {
    /** When sign-ups should open again, if known. */
    until: string | null;
    invited?: boolean;
    /** Takes focus when it replaces the form. */
    focus?: boolean;
  }
  let { until, invited = false, focus = false }: Props = $props();

  let heading: HTMLHeadingElement;
  // The server doesn't know the visitor's time zone, so it says how long instead.
  let when = $derived(until ? resumesIn(until) : "tomorrow");

  onMount(() => {
    if (until) when = resumesAt(until);
    if (focus) heading.focus();
  });
</script>

<div class="card">
  <h1 class="page-title mb-2 focus:outline-none" tabindex="-1" bind:this={heading}>We’re at capacity</h1>
  <p>Off Roast can’t take new accounts right now. Try again {when}.</p>
  {#if invited}<p class="mt-3">Keep your invite link and open it again then.</p>{/if}
  <p class="muted mt-3 mb-5">Until then, you can try everything in the demo. It keeps your changes in this browser.</p>
  <a class="btn w-full" href="/demo">Try the demo</a>
  <p class="muted mt-6 text-ui">Already have an account? <a class="touch-link" href="/login">Sign in</a>.</p>
</div>
