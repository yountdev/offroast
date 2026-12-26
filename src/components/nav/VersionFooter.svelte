<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../Icon.svelte";
  import { route } from "../../lib/client";
  import { isOn } from "./links";

  let { path }: { path: string } = $props();

  const builtAt = new Date(__APP_BUILT_AT__);
  const formatTime = (locale?: string, timeZone?: string) =>
    builtAt.toLocaleString(locale, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    });

  let buildTime = $state(formatTime("en-US", "UTC"));
  onMount(() => {
    buildTime = formatTime();
  });
</script>

<div class={[isOn(path, "/settings") ? "block" : "hidden md:block", "mx-auto mt-auto w-full max-w-[76rem] px-5 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-12"]}>
<footer
  class="flex flex-col items-center text-center md:flex-row md:flex-wrap md:items-baseline md:justify-between md:text-left gap-x-6 gap-y-1 border-t border-line pt-4 font-ui text-label text-muted"
>
  <div class="flex flex-col items-center gap-x-6 gap-y-1 md:flex-row md:flex-wrap md:items-baseline">
    <div class="flex items-baseline gap-2 font-mono">
      <span class="font-semibold text-ink">v{__APP_VERSION__}+{__APP_BUILD__}</span>
      <code title="Commit">({__APP_COMMIT__})</code>
    </div>
    <span>Built <time datetime={__APP_BUILT_AT__}>{buildTime}</time></span>
  </div>
  <nav aria-label="Footer" class="max-md:order-first max-md:mb-2">
    <a href={route("/help")} aria-current={path === "/help" || path.startsWith("/help/") ? "page" : undefined} class="mr-4 inline-flex items-center text-ui pointer-coarse:min-h-11"><span>Help</span></a>
    <a href={route("/changelog")} aria-current={path === "/changelog" ? "page" : undefined} class="mr-4 inline-flex items-center text-ui pointer-coarse:min-h-11"><span>Changelog</span></a>
    <a href="/privacy" aria-current={path === "/privacy" ? "page" : undefined} class="mr-4 inline-flex items-center text-ui pointer-coarse:min-h-11"><span>Privacy</span></a>
    <a href="/terms" aria-current={path === "/terms" ? "page" : undefined} class="mr-4 inline-flex items-center text-ui pointer-coarse:min-h-11"><span>Terms</span></a>
    <a href="https://github.com/yountdev/offroast" target="_blank" rel="noopener" class="inline-flex items-center gap-0.5 text-ui pointer-coarse:min-h-11"><span>GitHub</span><Icon name="arrow-up-right" size={13} /></a>
  </nav>
</footer>
</div>
