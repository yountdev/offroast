<script lang="ts">
  import { demo, route } from "../../lib/client";
  import { focusElement } from "../../lib/focus";
  import { feedbackUrl, helpFeedbackUrl } from "../../lib/feedback";
  import HelpNav from "./HelpNav.svelte";
  import SearchBox from "./SearchBox.svelte";
  import { helpParts, helpQuestions, helpSections, renderHelp, slugify } from "./render";
  import HelpEmbed from "./HelpEmbed.svelte";
  import { NO_SAMPLE, type HelpSample } from "./example";
  import { HELP_GROUPS, HELP_POPULAR, HELP_TOPICS, helpTopic } from "./topics";

  let { slug = null, sample = NO_SAMPLE }: { slug?: string | null; sample?: HelpSample } = $props();

  const topic = $derived(helpTopic(slug ?? undefined));
  const index = $derived(topic ? HELP_TOPICS.indexOf(topic) : -1);
  const prev = $derived(index > 0 ? HELP_TOPICS[index - 1] : null);
  const next = $derived(index >= 0 && index < HELP_TOPICS.length - 1 ? HELP_TOPICS[index + 1] : null);
  const parts = $derived(topic ? helpParts(renderHelp(topic.slug)) : []);
  const questions = helpQuestions();
  const popular = HELP_POPULAR.flatMap(([slug, id]) => questions.filter((q) => q.slug === slug && q.id === id));
  const columns = HELP_GROUPS.map((g) => [g]);

  // The demo keeps its route in the URL hash, so an in-page `#anchor` would be read as a route. Scroll instead.
  const scrollTo = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    focusElement(target);
  };
  function jump(event: MouseEvent) {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    const id = link?.getAttribute("href")?.slice(1);
    if (!id) return;
    event.preventDefault();
    scrollTo(id);
    pinned = id;
    activeId = id;
    // Put the section in the address bar so the link can be copied. The demo keeps its route in the hash, so the section goes after it.
    const url = demo ? `${location.hash.split("#").slice(0, 2).join("#")}#${id}` : `#${id}`;
    history.replaceState(history.state, "", url);
  }
  let activeId = $state("");
  // A section chosen by clicking stays highlighted until the reader scrolls on their own. Short pages can't scroll far enough to reach their last headings.
  let pinned: string | null = null;
  // Marks the section whose heading was last scrolled past, so the sidebar shows where you are.
  $effect(() => {
    const ids = contents.map((c) => c.id);
    if (ids.length < 2) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      let current = ids[0];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 120) current = id;
      }
      activeId = pinned ?? current;
    };
    const onScroll = () => (frame ||= requestAnimationFrame(update));
    const release = (event: Event) => {
      if (event instanceof KeyboardEvent && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) return;
      pinned = null;
    };
    const initial = location.hash.split("#").pop();
    pinned = initial && ids.includes(initial) ? initial : null;
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    window.addEventListener("keydown", release);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", release);
      cancelAnimationFrame(frame);
    };
  });

  $effect(() => {
    if (!demo || !topic) return;
    const id = location.hash.split("#")[2];
    if (id) requestAnimationFrame(() => scrollTo(id));
  });
  const contents = $derived(topic ? helpSections().filter((s) => s.slug === topic.slug && s.id) : []);
</script>

{#if topic}
  <div class="lg:grid lg:grid-cols-[12rem_minmax(0,42rem)] lg:items-start lg:gap-14 xl:grid-cols-[12rem_minmax(0,42rem)_12rem]">
    <HelpNav current={topic.slug} />
    <article class="min-w-0">
      <a href={route("/help")} class="mt-2 inline-flex items-center font-ui text-ui pointer-coarse:min-h-11 lg:hidden"><span>All help topics</span></a>
      <div class="page-head lg:mt-2"><h1 class="page-title">{topic.title}</h1></div>
      {#if contents.length > 1}
        <nav aria-label="On this page" onclick={jump} class="mt-1 mb-8 font-ui xl:hidden">
          <p class="m-0 mb-1.5 text-label text-muted">On this page</p>
          <ul class="m-0 grid list-none gap-1 p-0 text-ui">
            {#each contents as c}<li><a class="inline-flex items-center pointer-coarse:min-h-11" href={`#${c.id}`}><span>{c.title}</span></a></li>{/each}
          </ul>
        </nav>
      {/if}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="help-doc" onclick={jump}>{#each parts as part}{#if "embed" in part}<HelpEmbed name={part.embed} {sample} />{:else}{@html part.html}{/if}{/each}</div>
      <p class="mt-10 mb-0 font-ui text-ui text-muted">
        Wrong or unclear?
        <a href={helpFeedbackUrl(topic.title)} target="_blank" rel="noopener">Tell us on GitHub<span class="sr-only"> (opens in a new tab)</span></a>.
      </p>
      <nav aria-label="More help" class="mt-6 grid gap-3 border-t border-line pt-5 font-ui sm:grid-cols-2">
        {#if prev}<a href={route(`/help/${prev.slug}`)} class="help-step">
            <span class="text-label text-muted">Previous</span>
            <span>{prev.title}</span>
          </a>{:else}<span class="max-sm:hidden"></span>{/if}
        {#if next}<a href={route(`/help/${next.slug}`)} class="help-step sm:text-right">
            <span class="text-label text-muted">Next</span>
            <span>{next.title}</span>
          </a>{/if}
      </nav>
    </article>
    {#if contents.length > 1}
      <nav aria-label="On this page" onclick={jump} class="sticky top-6 mt-8 hidden font-ui xl:block">
        <p class="m-0 mb-2 text-label text-muted">On this page</p>
        <ul class="m-0 grid list-none gap-0.5 border-s border-line p-0 text-ui leading-snug">
          {#each contents as c}<li>
              <a
                href={`#${c.id}`}
                aria-current={activeId === c.id ? "location" : undefined}
                class="-ms-px block border-s-2 border-transparent py-1.5 ps-3 text-muted no-underline hover:text-ink aria-[current=location]:border-ink aria-[current=location]:font-medium aria-[current=location]:text-ink"
              >{c.title}</a>
            </li>{/each}
        </ul>
      </nav>
    {/if}
  </div>
{:else}
  <div class="page-head flex-wrap items-center gap-y-3">
    <h1 class="page-title">Help</h1>
    <div class="w-full sm:w-80"><SearchBox /></div>
  </div>

  <section aria-labelledby="help-popular" class="mb-10 font-ui">
    <h2 id="help-popular" class="mt-0 mb-1 text-label font-normal text-muted">Popular questions</h2>
    <ul class="m-0 grid list-none gap-x-10 gap-y-0.5 p-0 md:grid-cols-2">
      {#each popular as q}
        <li><a href={route(`/help/${q.slug}#${q.id}`)} class="inline-flex min-h-9 items-center pointer-coarse:min-h-11">{q.text}</a></li>
      {/each}
    </ul>
  </section>

  <div class="grid gap-x-10 gap-y-8 md:grid-cols-2">
      {#each columns as column}
        <div class="grid content-start gap-8">
          {#each column as group}
            {@const groupId = `help-group-${slugify(group.label)}`}
            <section aria-labelledby={groupId}>
              <h2 id={groupId} class="mt-0 mb-2 font-ui text-label font-normal text-muted">{group.label}</h2>
              <ul class="m-0 list-none divide-y divide-line rounded-md border border-line bg-surface p-0">
                {#each group.topics as t}
                  <li>
                    <a href={route(`/help/${t.slug}`)} class="group grid gap-0.5 px-4 py-3 font-ui no-underline hover:bg-sunken sm:px-5">
                      <span class="font-medium text-ink underline decoration-transparent underline-offset-[0.18em] group-hover:decoration-current">{t.title}</span>
                      <span class="text-ui text-muted">{t.summary}</span>
                    </a>
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
      {/each}
    </div>

  <div class="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border border-line bg-surface px-4 py-3 font-ui sm:px-5">
    <span class="mr-auto font-medium">Something missing or wrong?</span>
    <a class="btn btn-quiet" href={feedbackUrl("feature")} target="_blank" rel="noopener">Suggest a feature<span class="sr-only"> (opens GitHub in a new tab)</span></a>
    <a class="btn btn-quiet" href={feedbackUrl("bug")} target="_blank" rel="noopener">Report an issue<span class="sr-only"> (opens GitHub in a new tab)</span></a>
  </div>
{/if}
