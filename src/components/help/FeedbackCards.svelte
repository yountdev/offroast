<script lang="ts">
  import Icon from "../Icon.svelte";
  import { feedbackUrl } from "../../lib/feedback";

  const items = [
    { title: "Suggest a feature", hint: "An idea, or something you wish it did.", href: feedbackUrl("feature") },
    { title: "Report an issue", hint: "Something broken or wrong. Your app version is filled in for you.", href: feedbackUrl("bug") },
  ];
</script>

<section aria-labelledby="feedback-heading" class="mb-10 font-ui">
  <h2 id="feedback-heading" class="mt-0 mb-1 text-[1.25rem]">Feedback</h2>
  <p class="mt-0 mb-4 max-w-[62ch] text-[0.9rem] text-muted">Both open GitHub, where you'll need an account.</p>
  <div class="grid gap-3 md:grid-cols-2 md:gap-x-10">
    {#each items as i}
      <a href={i.href} target="_blank" rel="noopener" class="group grid gap-2 rounded-md border border-line bg-surface p-5 no-underline hover:bg-sunken">
        <span class="flex items-center justify-between gap-3 text-[1.15rem] font-semibold text-ink">
          <span class="underline decoration-transparent underline-offset-[0.18em] group-hover:decoration-current">{i.title}</span>
          <Icon name="arrow-up-right" />
        </span>
        <span class="text-[0.9rem] text-muted">{i.hint}<span class="sr-only"> Opens GitHub in a new tab.</span></span>
      </a>
    {/each}
  </div>
</section>
