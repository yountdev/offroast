<script lang="ts">
  import Icon, { type IconName } from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { feedbackUrl } from "../../lib/feedback";
  import { SETTINGS_GROUPS, type SettingsPage } from "../settings/pages";

  /** A null page is the menu itself, which only phones stay on. */
  let {
    page,
    hide = [],
    values = {},
  }: { page: SettingsPage | null; hide?: SettingsPage[]; values?: Partial<Record<SettingsPage, string>> } = $props();

  const groups = $derived(
    SETTINGS_GROUPS.map((g) => ({ ...g, pages: g.pages.filter((p) => !hide.includes(p.key)) })).filter((g) => g.pages.length),
  );
  const support: { href: string; label: string; icon: IconName; external?: boolean }[] = [
    { href: route("/help"), label: "Help", icon: "question" },
    { href: feedbackUrl("feature"), label: "Suggest a feature", icon: "lightbulb", external: true },
    { href: feedbackUrl("bug"), label: "Report an issue", icon: "bug", external: true },
  ];
  const panel = "max-md:overflow-hidden max-md:rounded-md max-md:border max-md:border-line max-md:bg-surface";
  const row =
    "relative isolate flex items-center gap-3 px-4 text-base text-muted no-underline hover:bg-sunken hover:text-ink max-md:min-h-12 max-md:text-ink max-md:not-first:border-t max-md:border-line max-md:focus-visible:-outline-offset-2 max-md:focus-visible:rounded-none max-md:first:focus-visible:rounded-t-[5px] max-md:last:focus-visible:rounded-b-[5px] md:min-h-11 md:scroll-my-3 md:rounded-md md:border md:border-transparent md:gap-2.5 md:px-2.5 md:pointer-fine:min-h-9";
</script>

{#if page}
  <a href={route("/settings")} class="row-action -ml-2.5 mb-2 gap-1 no-underline md:hidden"><Icon name="caret-left" size={16} />Settings</a>
{/if}
<!-- A sidebar from md up, and on phones the Settings page itself. -->
<nav aria-label="Settings" class={`mb-7 font-ui md:top-6 md:mb-0 md:[@media(min-height:42rem)]:sticky ${page ? "max-md:hidden" : ""}`}>
  <div class="grid gap-4" data-side-nav>
    {#each groups as group (group.label)}
      <div role="group" aria-label={group.label} class={`grid md:gap-0.5 ${panel}`}>
        {#each group.pages as p (p.key)}
          <a href={route(p.href)} aria-current={p.key === page ? "page" : undefined} class={`${row} aria-[current=page]:font-semibold aria-[current=page]:text-ink`}>
            <Icon name={p.icon as IconName} />
            <span class="bold-reserve min-w-0 flex-1" data-label={p.label}>{p.label}</span>
            {#if values[p.key]}<span class="text-label font-normal text-muted" data-settings-value={p.key}>{values[p.key]}</span>{/if}
            <span class="flex text-muted md:hidden"><Icon name="caret-right" size={16} /></span>
            <span data-side-marker></span>
          </a>
        {/each}
      </div>
    {/each}
    <div role="group" aria-label="Help and feedback" class={`grid md:gap-0.5 md:border-t md:border-line md:pt-3 ${panel}`}>
      {#each support as s (s.label)}
        <a href={s.href} class={row} target={s.external ? "_blank" : undefined} rel={s.external ? "noopener" : undefined}>
          <Icon name={s.icon} />
          <span class="min-w-0 flex-1">{s.label}{#if s.external}<span class="sr-only"> (opens on GitHub in a new tab)</span>{/if}</span>
          {#if s.external}
            <Icon name="arrow-up-right" size={16} />
          {:else}
            <span class="flex text-muted md:hidden"><Icon name="caret-right" size={16} /></span>
          {/if}
        </a>
      {/each}
    </div>
  </div>
</nav>
