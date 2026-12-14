<script lang="ts">
  import { route } from "../../lib/client";
  import { SETTINGS_GROUPS, type SettingsPage } from "../settings/pages";

  let { page, hide = [], priceTracking = true }: { page: SettingsPage; hide?: SettingsPage[]; priceTracking?: boolean } = $props();
  const groups = $derived(
    SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => !hide.includes(p.key)) })).filter((g) => g.pages.length),
  );
</script>

<nav aria-label="Settings" data-settings-nav class="relative mb-7 border-b border-line font-ui lg:sticky lg:top-6 lg:mb-0 lg:border-b-0">
  <div data-settings-scroller class="overflow-x-auto overflow-y-hidden overscroll-x-none [scrollbar-width:none] lg:overflow-visible">
    <div class="flex lg:grid lg:gap-5">
      {#each groups as group}
        <div class="flex shrink-0 lg:grid lg:gap-0.5">
          {#if group.label}
            <p class="m-0 hidden px-3 pb-1 text-[0.8rem] text-muted lg:block">{group.label}</p>
          {/if}
          {#each group.pages as p}
            <a
              href={route(p.href)}
              data-prices-nav={p.key === "prices" ? true : undefined}
              style:display={p.key === "prices" && !priceTracking ? "none" : undefined}
              aria-current={p.key === page ? "page" : undefined}
              class="flex min-h-11 items-center border-b-2 border-transparent px-3 text-[0.95rem] whitespace-nowrap text-muted no-underline hover:text-ink aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink lg:min-h-9 lg:rounded-md lg:border-b-0 lg:hover:bg-sunken lg:aria-[current=page]:bg-sunken"
            >
              {p.label}
            </a>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</nav>
