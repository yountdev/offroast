<script lang="ts">
  import { route } from "../../lib/client";
  import { HELP_GROUPS } from "./topics";

  let { current }: { current: string } = $props();
</script>

<nav aria-label="Help topics" data-side-nav class="hidden font-ui lg:sticky lg:top-6 lg:mt-8 lg:grid lg:gap-5">
  {#each HELP_GROUPS as group}
    <div class="grid gap-0.5">
      <p class="m-0 px-3 pb-1 text-[0.78rem] font-semibold tracking-wide text-ink">{group.label}</p>
      {#each group.topics as t}
        <a
          href={route(`/help/${t.slug}`)}
          aria-current={t.slug === current ? "page" : undefined}
          class="relative isolate flex min-h-9 items-center rounded-md px-3 text-base text-muted no-underline hover:bg-sunken hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink"
        >
          <span class="bold-reserve" data-label={t.title}>{t.title}</span>
          <span data-side-marker></span>
        </a>
      {/each}
    </div>
  {/each}
</nav>
