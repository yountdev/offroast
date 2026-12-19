<script lang="ts">
  import { route } from "../../lib/client";
  import { SETTINGS_GROUPS, type SettingsPage } from "../settings/pages";

  let { page, hide = [] }: { page: SettingsPage; hide?: SettingsPage[] } = $props();
  const groups = $derived(
    SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => !hide.includes(p.key)) })).filter((g) => g.pages.length),
  );
</script>

<nav aria-label="Settings" data-side-nav class="mb-7 font-ui lg:sticky lg:top-6 lg:mb-0">
  <div class="flex flex-wrap gap-1 lg:grid lg:gap-5">
    {#each groups as group}
      <div class="contents lg:grid lg:gap-0.5">
        {#if group.label}
          <p class="m-0 hidden px-3 pb-1 text-[0.8rem] text-muted lg:block">{group.label}</p>
        {/if}
        {#each group.pages as p}
          <a
            href={route(p.href)}
            aria-current={p.key === page ? "page" : undefined}
            class="relative isolate flex min-h-10 items-center rounded-md border border-line px-2.5 text-[0.88rem] whitespace-nowrap text-muted no-underline hover:text-ink aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink pointer-coarse:min-h-11 lg:min-h-9 lg:border-transparent lg:text-base lg:hover:bg-sunken lg:aria-[current=page]:border-transparent"
          >
            <span class="bold-reserve" data-label={p.label}>{p.label}</span>
            <span data-side-marker></span>
          </a>
        {/each}
      </div>
    {/each}
  </div>
</nav>
