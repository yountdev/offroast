<script lang="ts">
  import { onMount } from "svelte";
  import { formatDeletionDate, readAccountDeleted } from "../../lib/account-deleted";
  import LiveStatus from "../LiveStatus.svelte";

  let heading = $state<HTMLHeadingElement>();
  let formattedDate = $state<string | null>(null);

  const summary = $derived(
    formattedDate
      ? `Everything in your account goes on ${formattedDate}. You’ve been signed out everywhere, and we sent a confirmation email.`
      : "Everything in your account goes in 7 days. You’ve been signed out everywhere, and we sent a confirmation email.",
  );

  const recoveryHint = $derived(
    formattedDate
      ? "Changed your mind? Sign in before that date and choose Keep my account."
      : "Changed your mind? Sign in before then and choose Keep my account.",
  );

  onMount(() => {
    const deletingAt = readAccountDeleted();
    if (deletingAt) formattedDate = formatDeletionDate(deletingAt);
    heading?.focus();
  });
</script>

<section class="card" aria-labelledby="account-deleted-heading">
  <h1 id="account-deleted-heading" class="page-title mb-4 focus:outline-none" tabindex="-1" bind:this={heading}>
    Account set to be deleted
  </h1>
  <p class="mb-4">{summary}</p>
  <p class="muted mb-7">{recoveryHint}</p>
  <div class="flex flex-col gap-3">
    <a class="btn w-full" href="/">Back to Off Roast</a>
    <a class="btn btn-quiet w-full" href="/login">Sign in to keep your account</a>
  </div>
  <LiveStatus message={`Account set to be deleted. ${summary}`} politeness="status" visibility="sr-only" />
</section>
