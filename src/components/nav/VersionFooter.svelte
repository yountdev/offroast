<script lang="ts">
  import { onMount } from "svelte";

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

  let deployed = $state(formatTime("en-US", "UTC"));
  onMount(() => {
    deployed = formatTime();
  });
</script>

<footer class="mt-16 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-line pt-4 font-ui text-[0.78rem] text-muted">
  <div class="flex items-baseline gap-2">
    <span class="font-semibold text-ink">v{__APP_VERSION__}</span>
    <code title="Commit">{__APP_COMMIT__}</code>
  </div>
  <span>Deployed <time class="tabular-nums" datetime={__APP_BUILT_AT__}>{deployed}</time></span>
</footer>
