<script lang="ts">
  import Icon from "../Icon.svelte";
  import MobileSheet from "../MobileSheet.svelte";
  import { route } from "../../lib/client";
  import { HELP_GROUPS } from "./topics";

  let { current }: { current: string } = $props();
  const group = $derived(HELP_GROUPS.find((g) => g.topics.some((t) => t.slug === current)));
  const topic = $derived(group?.topics.find((t) => t.slug === current));
</script>

<!-- One list: a sheet behind a button below lg, a sidebar from lg up. -->
<nav aria-label="Help topics" class="mt-2 mb-2.5 font-ui lg:sticky lg:top-6 lg:mt-8 lg:mb-0">
  <button
    type="button"
    data-sheet-trigger="help-menu"
    data-side-toggle
    aria-haspopup="dialog"
    aria-controls="help-menu"
    aria-expanded="false"
    class="flex min-h-11 min-w-11 w-full cursor-pointer items-center gap-3 rounded-md border border-field bg-surface px-3.5 py-2 text-left text-base text-ink hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
  >
    <span class="min-w-0 flex-1 truncate">
      <span class="sr-only">Help topic:</span>
      {#if group?.label}<span class="text-muted">{group.label} <span aria-hidden="true">/</span></span>{/if}
      <span class="font-semibold">{topic?.title}</span>
    </span>
    <Icon name="caret-down" size={16} />
  </button>
  <MobileSheet id="help-menu" title="Help topics" closeLabel="Close help topics" breakpoint="64rem" class="help-menu" data-side-nav>
    <div class="lg:hidden">
      <a
        href={route("/help")}
        class="flex min-h-11 scroll-my-3 items-center rounded-md px-3 text-base font-medium text-ink no-underline hover:bg-sunken"
      >
        All help topics
      </a>
    </div>
    {#each HELP_GROUPS as group}
      <div role="group" aria-label={group.label} class="grid gap-0.5">
        <p aria-hidden="true" class="m-0 px-3 pb-1 text-label font-semibold tracking-wide text-ink max-lg:font-normal max-lg:tracking-normal max-lg:text-muted">
          {group.label}
        </p>
        {#each group.topics as t}
          <a
            href={route(`/help/${t.slug}`)}
            aria-current={t.slug === current ? "page" : undefined}
            class="relative isolate flex min-h-11 scroll-my-3 items-center rounded-md px-3 text-base text-muted no-underline hover:bg-sunken hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink max-lg:text-ink lg:pointer-fine:min-h-9"
          >
            <span class="bold-reserve" data-label={t.title}>{t.title}</span>
            <span data-side-marker></span>
          </a>
        {/each}
      </div>
    {/each}
  </MobileSheet>
</nav>
