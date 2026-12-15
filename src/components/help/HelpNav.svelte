<script lang="ts">
  import { route } from "../../lib/client";
  import { HELP_GROUPS } from "./topics";

  let { current }: { current: string } = $props();
</script>

<nav aria-label="Help topics" class="hidden font-ui lg:sticky lg:top-6 lg:grid lg:gap-5">
  {#each HELP_GROUPS as group}
    <div class="grid gap-0.5">
      <p class="m-0 px-3 pb-1 text-[0.8rem] text-muted">{group.label}</p>
      {#each group.topics as t}
        <a
          href={route(`/help/${t.slug}`)}
          aria-current={t.slug === current ? "page" : undefined}
          class="flex min-h-9 items-center rounded-md px-3 text-base text-muted no-underline hover:bg-sunken hover:text-ink aria-[current=page]:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-ink"
        >
          {t.title}
        </a>
      {/each}
    </div>
  {/each}
</nav>
