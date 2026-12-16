<script lang="ts">
  import Icon from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { TOP_LINKS, currentFor } from "./links";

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

{#snippet wordmark()}
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/brand/wordmark-reversed.svg" />
    <img src="/brand/wordmark.svg" width="145" height="31" alt="Off Roast" />
  </picture>
{/snippet}

<header data-site-header class="border-b border-line bg-bg">
  <div class="mx-auto flex max-w-[76rem] items-center gap-3 px-4 py-2 md:gap-2 md:py-0 lg:gap-6 lg:px-5">
    {#if back}
      <a class="-ml-2 flex min-h-11 items-center gap-1 pr-2 font-ui text-ink no-underline md:hidden" href={route("/")} data-back>
        <Icon name="caret-left" size={22} />
        Back
      </a>
    {:else}
      <a class="flex min-h-11 w-[7.5rem] items-center text-ink no-underline md:hidden" href={route("/")} aria-label="Off Roast home">
        {@render wordmark()}
      </a>
    {/if}
    <a class="hidden min-h-11 w-[6rem] shrink-0 items-center text-ink no-underline md:flex lg:w-[7.5rem]" href={route("/")} aria-label="Off Roast home">
      {@render wordmark()}
    </a>
    <nav aria-label="Main" class="hidden flex-1 items-stretch gap-0.5 self-stretch font-ui md:flex md:text-[0.88rem] lg:gap-1 lg:text-base">
      {#each TOP_LINKS as l}
        <a
          class="relative flex min-h-14 items-center border-b-2 border-transparent px-1.5 whitespace-nowrap text-muted no-underline hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink lg:px-3"
          href={route(l.href)}
          aria-current={current(l.href)}
        >
          {l.label}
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
              <span>{rewindYear} Rewind</span>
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
    <div class="ml-auto flex shrink-0 items-center gap-1.5 self-stretch lg:gap-2">
      {#if rewindYear && rewindOnPhones}
        <a
          href={route("/rewind")}
          aria-current={current("/rewind")}
          data-rewind-nav
          style:display={rewindHidden ? "none" : undefined}
          class="-mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 font-ui text-[0.88rem] font-medium whitespace-nowrap text-ink no-underline hover:bg-sunken aria-[current=page]:font-semibold aria-[current=page]:text-accent md:hidden"
        >
          <span class="inline-flex text-accent">
            <Icon name="gift" size={16} />
          </span>
          <span>{rewindYear} Rewind</span>
        </a>
      {/if}
      <a
        class="relative hidden min-h-11 items-center self-stretch px-1.5 font-ui whitespace-nowrap text-muted no-underline hover:text-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink md:flex md:text-[0.88rem] lg:px-3 lg:text-base"
        href={route("/settings")}
        aria-current={current("/settings")}
      >
        Settings
        <span data-nav-marker></span>
      </a>
      <a
        class="btn btn-small hidden shrink-0 whitespace-nowrap aria-[current=page]:bg-[color-mix(in_srgb,var(--color-accent)_70%,var(--color-ink))] md:inline-flex"
        href={route("/add")}
        aria-current={current("/add")}
      >
        <Icon name="plus" size={16} />
        Add bag
      </a>
    </div>
  </div>
</header>
