<script lang="ts">
  import Icon from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { TABS, currentFor, navRoute } from "./links";

  let { path }: { path: string } = $props();
  const current = (href: string) => currentFor(path, href);
  const tab =
    "group relative flex min-h-14 flex-col items-center justify-center gap-[0.15rem] px-1 text-micro text-muted no-underline aria-[current=page]:font-semibold aria-[current=page]:text-ink";
  const marker = "absolute top-0 h-[3px] w-8 rounded-b bg-ink opacity-0 group-aria-[current=page]:opacity-100";
</script>

{#snippet tabLink(t: (typeof TABS)[number])}
  <a class={tab} href={navRoute(t.href)} aria-current={current(t.href)}>
    <span data-nav-marker class={marker}></span>
    <Icon name={t.icon} size={22} />
    {t.label}
  </a>
{/snippet}

<nav
  aria-label="Main"
  data-tabbar
  class="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] font-ui backdrop-blur md:hidden"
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
  </div>
</nav>
