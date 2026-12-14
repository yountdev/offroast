<script lang="ts">
  import { onMount } from "svelte";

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

<footer
  class={[
    path === "/settings" ? "flex" : "hidden md:flex",
    "mt-16 flex-col items-center text-center md:flex-row md:flex-wrap md:items-baseline md:justify-between md:text-left gap-x-6 gap-y-1 border-t border-line pt-4 font-ui text-[0.78rem] text-muted",
  ]}
>
  <div class="flex items-baseline gap-2 font-mono">
    <span class="font-semibold text-ink">v{__APP_VERSION__}</span>
    <code title="Commit">({__APP_COMMIT__})</code>
  </div>
  <span>Built <time datetime={__APP_BUILT_AT__}>{buildTime}</time></span>
</footer>
