<script lang="ts">
  import Icon from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { TOP_LINKS, currentFor, navRoute } from "./links";
  import Wordmark from "./Wordmark.svelte";

  interface Props {
    path: string;
    back?: boolean;
    rewindYear?: number | null;
    rewindHidden?: boolean;
    rewindOnPhones?: boolean;
  }

  let { path, back = false, rewindYear = null, rewindHidden = false, rewindOnPhones = false }: Props = $props();
  const current = (href: string) => currentFor(path, href);
</script>

<header data-site-header class="border-b border-line bg-bg">
  <div class="mx-auto flex max-w-[76rem] items-center gap-2 px-4 py-2 md:py-0 lg:gap-6 lg:px-5">
    {#if back}
      <a class="-ml-2 flex min-h-11 items-center gap-1 pr-2 font-ui text-ink no-underline md:hidden" href={route("/")} data-back>
        <Icon name="caret-left" size={22} />
        Back
      </a>
    {/if}
    <a
      class={`${back ? "hidden md:flex" : "flex"} min-h-11 w-[7.5rem] shrink-0 items-center text-ink no-underline md:w-[6rem] lg:w-[7.5rem] [&_img]:-translate-x-[2.8%]`}
      href={route("/")}
      aria-label="Off Roast home"
    >
      <Wordmark />
    </a>
    <nav aria-label="Main" class="hidden flex-1 items-stretch gap-0.5 self-stretch font-ui md:flex md:text-ui lg:gap-1 lg:text-base">
      {#each TOP_LINKS as l}
        <a
          class="relative flex min-h-14 items-center border-b-2 border-transparent px-1.5 whitespace-nowrap text-muted no-underline hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink lg:px-3"
          href={route(l.href)}
          aria-current={current(l.href)}
        >
          <span class="bold-reserve" data-label={l.label}>{l.label}</span>
          <span data-nav-marker></span>
        </a>
      {/each}
      {#if rewindYear}
        <div class="flex items-stretch" data-rewind-nav style:display={rewindHidden ? "none" : undefined}>
          <span aria-hidden="true" class="mx-1 my-auto h-4 w-px bg-line lg:mx-2"></span>
          <div class="group flex">
            <a
              href={route("/rewind")}
              aria-current={current("/rewind")}
              class="relative flex min-h-14 items-center gap-1.5 border-b-2 border-transparent pr-1 pl-1.5 whitespace-nowrap text-ink no-underline hover:text-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent lg:pl-3"
            >
              <span class="inline-flex text-accent">
                <Icon name="gift" size={16} />
              </span>
              <span class="bold-reserve" data-label={`${rewindYear} Rewind`}>{rewindYear} Rewind</span>
              <span data-nav-marker></span>
            </a>
            <button
              type="button"
              class="pointer-events-none my-auto grid size-6 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-muted opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-sunken hover:text-ink focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none pointer-coarse:hidden lg:mr-1"
              aria-label={`Hide ${rewindYear} Rewind from the menu`}
              title="Hide from the menu"
              data-rewind-dismiss={rewindYear}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        </div>
      {/if}
    </nav>
    <div class="ml-auto flex shrink-0 items-center gap-1 self-stretch md:gap-1.5 lg:gap-2">
      {#if rewindYear && rewindOnPhones}
        <a
          href={route("/rewind")}
          aria-current={current("/rewind")}
          data-rewind-nav
          style:display={rewindHidden ? "none" : undefined}
          class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 font-ui text-ui whitespace-nowrap text-ink no-underline hover:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-accent md:hidden"
        >
          <span class="inline-flex text-accent">
            <Icon name="gift" size={16} />
          </span>
          <span>{rewindYear} Rewind</span>
        </a>
      {/if}
      <a
        class="relative -mr-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-muted no-underline hover:bg-sunken hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink md:mr-0 md:flex md:min-w-0 md:self-stretch md:rounded-none md:px-1.5 md:font-ui md:text-ui md:whitespace-nowrap md:hover:bg-transparent lg:px-3 lg:text-base"
        href={navRoute("/settings")}
        data-settings-link
        aria-label="Settings"
        aria-current={current("/settings")}
      >
        <span class="inline-flex md:hidden">
          <Icon name="gear" size={22} />
        </span>
        <span class="hidden md:inline-flex">
          <span class="bold-reserve" data-label="Settings">Settings</span>
        </span>
        <span data-nav-marker class="hidden md:block"></span>
      </a>
      <a
        class="btn btn-small hidden shrink-0 whitespace-nowrap aria-[current=page]:border-accent/50 aria-[current=page]:bg-sunken aria-[current=page]:text-accent aria-[current=page]:hover:bg-sunken md:inline-flex"
        href={route("/add")}
        aria-current={current("/add")}
      >
        <Icon name="plus" size={16} />
        Add bag
      </a>
    </div>
  </div>
</header>
