<script lang="ts">
  import { HOME_TIME_ZONE } from "../../shared/dates";

  const deployed = new Date(__APP_BUILT_AT__).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: HOME_TIME_ZONE,
    timeZoneName: "short",
  });
</script>

<footer class="mt-16 border-t border-line pt-4 font-ui text-[0.78rem] text-muted">
  v{__APP_VERSION__} / <span title="Commit">{__APP_COMMIT__}</span> /
  <time datetime={__APP_BUILT_AT__} title="Deployed">{deployed}</time>
</footer>
