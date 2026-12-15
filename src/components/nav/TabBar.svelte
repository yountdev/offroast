<script lang="ts">
  import Icon from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { MORE_LINKS, TABS, currentFor, isOn } from "./links";

  let { path }: { path: string } = $props();
  const current = (href: string) => currentFor(path, href);
  const moreOn = $derived(MORE_LINKS.some((l) => isOn(path, l.href)));
  const tab =
    "group relative flex min-h-14 flex-col items-center justify-center gap-[0.15rem] px-1 text-[0.72rem] text-muted no-underline aria-[current=page]:font-semibold aria-[current=page]:text-ink";
  const marker = "absolute top-0 h-[3px] w-8 rounded-b bg-ink opacity-0 group-aria-[current=page]:opacity-100";
</script>

{#snippet tabLink(t: (typeof TABS)[number])}
  <a class={tab} href={route(t.href)} aria-current={current(t.href)}>
    <span class={marker}></span>
    <Icon name={t.icon} size={22} />
    {t.label}
  </a>
{/snippet}

<nav
  aria-label="Main"
  data-tabbar
  class="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] font-ui backdrop-blur md:hidden"
>
  <div class="mx-auto grid max-w-[32rem] grid-cols-5">
    {#each TABS.slice(0, 2) as t}{@render tabLink(t)}{/each}
    <a class={tab} href={route("/add")} aria-current={current("/add")}>
      <span
        class="grid size-10 place-items-center rounded-full bg-accent text-surface group-aria-[current=page]:outline-2 group-aria-[current=page]:outline-offset-2 group-aria-[current=page]:outline-accent"
      >
        <Icon name="plus" size={22} />
      </span>
      <span class="sr-only">Add bag</span>
    </a>
    {#each TABS.slice(2) as t}{@render tabLink(t)}{/each}
    <button
      type="button"
      class={`${tab} cursor-pointer border-0 bg-transparent font-ui`}
      popovertarget="more-menu"
      aria-haspopup="menu"
      aria-expanded="false"
      aria-current={moreOn ? "page" : undefined}
      data-more-button
    >
      <span class={marker}></span>
      <Icon name="dots-three" size={22} />
      More
    </button>
  </div>
</nav>
<div id="more-menu" popover role="menu" class="more-menu" data-more-menu>
  {#each MORE_LINKS as l}
    <a role="menuitem" class="bag-menu-item text-ink no-underline aria-[current=page]:font-semibold" href={route(l.href)} aria-current={current(l.href)}>
      <Icon name={l.icon} size={17} />
      {l.label}
    </a>
  {/each}
</div>
