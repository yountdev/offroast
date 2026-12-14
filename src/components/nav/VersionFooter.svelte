<script lang="ts">
  const builtAt = new Date(__APP_BUILT_AT__);
  const date = builtAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
</script>

<footer class="mt-16 border-t border-line pt-4 font-ui text-[0.78rem] text-muted">
  v{__APP_VERSION__} · <span title="Commit">{__APP_COMMIT__}</span> ·
  <time datetime={__APP_BUILT_AT__} title="Deployed">{date}</time>
</footer>
