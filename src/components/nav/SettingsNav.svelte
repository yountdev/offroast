<script lang="ts">
  import Icon from "../Icon.svelte";
  import MobileSheet from "../MobileSheet.svelte";
  import { route } from "../../lib/client";
  import { SETTINGS_GROUPS, type SettingsPage } from "../settings/pages";

  let { page, hide = [] }: { page: SettingsPage; hide?: SettingsPage[] } = $props();
  const groups = $derived(
    SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => !hide.includes(p.key)) })).filter((g) => g.pages.length),
  );
  const group = $derived(groups.find((g) => g.pages.some((p) => p.key === page)));
  const label = $derived(group?.pages.find((p) => p.key === page)?.label);
</script>

<!-- One list: a sheet behind a button on phones, a sidebar from md up. -->
<nav aria-label="Settings" class="mb-7 font-ui md:mb-0 md:[@media(min-height:36rem)]:sticky md:top-6 lg:sticky">
  <button
    type="button"
    data-sheet-trigger="settings-menu"
    data-side-toggle
    aria-haspopup="dialog"
    aria-controls="settings-menu"
    aria-expanded="false"
    class="flex min-h-12 min-w-11 w-full cursor-pointer items-center gap-3 rounded-md border border-field bg-surface px-3.5 py-2 text-left text-base text-ink hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:hidden"
  >
    <span class="min-w-0 flex-1">
      <span class="sr-only">Settings page:</span>
      {#if group?.label}<span class="text-muted">{group.label} <span aria-hidden="true">/</span></span>{/if}
      <span class="font-semibold">{label}</span>
    </span>
    <Icon name="caret-down" size={16} />
  </button>
  <MobileSheet id="settings-menu" title="Settings" closeLabel="Close settings" breakpoint="48rem" class="settings-menu" data-side-nav>
    {#each groups as group}
      <div role="group" aria-label={group.label ?? undefined} class="grid gap-0.5">
        {#if group.label}
          <p aria-hidden="true" class="m-0 px-3 pb-1 text-label text-muted">{group.label}</p>
        {/if}
        {#each group.pages as p}
          <a
            href={route(p.href)}
            aria-current={p.key === page ? "page" : undefined}
            class="relative isolate flex min-h-11 scroll-my-3 items-center rounded-md px-3 text-base text-muted no-underline hover:bg-sunken hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink max-md:text-ink md:border md:border-transparent md:px-2.5 md:pointer-fine:min-h-9"
          >
            <span class="bold-reserve" data-label={p.label}>{p.label}</span>
            <span data-side-marker></span>
          </a>
        {/each}
      </div>
    {/each}
  </MobileSheet>
</nav>
