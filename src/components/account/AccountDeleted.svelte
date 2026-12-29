<script lang="ts">
  import { onMount } from "svelte";
  import { readAccountDeleted } from "../../lib/account-deleted";
  import LiveStatus from "../LiveStatus.svelte";

  // Without this the component accepts no attributes at all, not even client:idle or client:load.
  let {}: Record<string, unknown> = $props();

  let heading = $state<HTMLHeadingElement>();
  let formattedDate = $state<string | null>(null);

  const summary = $derived(
    formattedDate
      ? `Your account and its contents will be deleted on ${formattedDate}. You’ve been signed out everywhere.`
      : "If you requested deletion, your account and its contents will be deleted 7 days after your request.",
  );

  const recoveryHint = $derived(
    formattedDate
      ? "Changed your mind? Sign in before that date and choose Keep my account."
      : "Sign in to check your account status or cancel a pending deletion.",
  );

  onMount(() => {
    formattedDate = readAccountDeleted();
    heading?.focus();
  });
</script>

<section class="card" aria-labelledby="account-deleted-heading">
  <h1 id="account-deleted-heading" class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>
    {formattedDate ? "Account set to be deleted" : "Account deletion"}
  </h1>
  <p class="mb-4">{summary}</p>
  <p class="muted mb-7">{recoveryHint}</p>
  <div class="flex flex-col gap-3">
    <a class="btn w-full" href="/">Back to Off Roast</a>
    <a class="btn btn-quiet w-full" href="/login">Sign in to keep your account</a>
  </div>
  <LiveStatus message={`${formattedDate ? "Account set to be deleted" : "Account deletion"}. ${summary}`} politeness="status" visibility="sr-only" />
</section>
