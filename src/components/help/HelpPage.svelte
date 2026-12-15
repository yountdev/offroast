<script lang="ts">
  import { route } from "../../lib/client";
  import HelpNav from "./HelpNav.svelte";
  import { HELP_GROUPS, HELP_TOPICS, helpTopic } from "./topics";
  import AddingBags from "./topics/AddingBags.svelte";
  import Bags from "./topics/Bags.svelte";
  import BoardHistory from "./topics/BoardHistory.svelte";
  import Freezing from "./topics/Freezing.svelte";
  import Prices from "./topics/Prices.svelte";
  import Queue from "./topics/Queue.svelte";
  import RestWindows from "./topics/RestWindows.svelte";
  import Rewind from "./topics/Rewind.svelte";
  import Settings from "./topics/Settings.svelte";
  import Stats from "./topics/Stats.svelte";

  let { slug = null }: { slug?: string | null } = $props();

  const BODIES = {
    bags: Bags,
    "adding-bags": AddingBags,
    queue: Queue,
    "rest-windows": RestWindows,
    freezing: Freezing,
    "board-history": BoardHistory,
    stats: Stats,
    prices: Prices,
    rewind: Rewind,
    settings: Settings,
  } as const;

  const topic = $derived(helpTopic(slug ?? undefined));
  const index = $derived(topic ? HELP_TOPICS.indexOf(topic) : -1);
  const prev = $derived(index > 0 ? HELP_TOPICS[index - 1] : null);
  const next = $derived(index >= 0 && index < HELP_TOPICS.length - 1 ? HELP_TOPICS[index + 1] : null);
  const Body = $derived(topic ? BODIES[topic.slug as keyof typeof BODIES] : null);
</script>

{#if topic && Body}
  <div class="lg:grid lg:grid-cols-[12rem_minmax(0,42rem)] lg:items-start lg:gap-14">
    <HelpNav current={topic.slug} />
    <article class="min-w-0">
      <a href={route("/help")} class="mt-2 inline-flex items-center font-ui text-[0.9rem] pointer-coarse:min-h-11 lg:hidden"><span>All help topics</span></a>
      <div class="page-head lg:mt-2"><h1 class="page-title">{topic.title}</h1></div>
      <div class="help-doc"><Body /></div>
      <nav aria-label="More help" class="mt-12 grid gap-3 border-t border-line pt-5 font-ui sm:grid-cols-2">
        {#if prev}<a href={route(`/help/${prev.slug}`)} class="help-step">
            <span class="text-[0.82rem] text-muted">Previous</span>
            <span>{prev.title}</span>
          </a>{:else}<span class="max-sm:hidden"></span>{/if}
        {#if next}<a href={route(`/help/${next.slug}`)} class="help-step sm:text-right">
            <span class="text-[0.82rem] text-muted">Next</span>
            <span>{next.title}</span>
          </a>{/if}
      </nav>
    </article>
  </div>
{:else}
  <div class="page-head"><h1 class="page-title">Help</h1></div>
  <p class="mt-0 mb-8 max-w-[62ch] font-ui text-pretty text-muted">
    How Off Roast counts, sorts and estimates things. Start with Bags and states if you’re new, or jump to the page you have a question about.
  </p>
  <div class="grid gap-8 md:grid-cols-2 md:gap-x-10">
    {#each HELP_GROUPS as group, g}
      <section aria-labelledby={`help-group-${g}`}>
        <h2 id={`help-group-${g}`} class="mt-0 mb-2 font-ui text-[0.82rem] font-normal text-muted">{group.label}</h2>
        <ul class="m-0 list-none divide-y divide-line rounded-md border border-line bg-surface p-0">
          {#each group.topics as t}
            <li>
              <a href={route(`/help/${t.slug}`)} class="group grid gap-0.5 px-4 py-3 font-ui no-underline hover:bg-sunken sm:px-5">
                <span class="font-medium text-ink underline decoration-transparent underline-offset-[0.18em] group-hover:decoration-current">{t.title}</span>
                <span class="text-[0.88rem] text-muted">{t.summary}</span>
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{/if}
