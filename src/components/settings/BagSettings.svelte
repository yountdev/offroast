<script lang="ts">
  import SettingsForm from "../SettingsForm.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import type { Settings } from "../../lib/db/stats";
  let { settings }: { settings: Settings } = $props();
</script>

<section id="display" class="settings-section">
  <h2>Bag details</h2>
  <SettingToggles
    items={[
      {
        key: "coffee_name_enabled",
        title: "Coffee name",
        hint: "Adds a Name field to bags. Turn it off to identify bags by origin, process, and variety.",
        on: settings.coffee_name_enabled,
      },
      {
        key: "show_roast_level",
        title: "Show roast level",
        hint: "Shows UL to D on lists, plus a roast chart in Stats.",
        on: settings.show_roast_level,
      },
      {
        key: "agtron_enabled",
        title: "Agtron",
        hint: "Adds an Agtron field to bags and uses it in the rest window.",
        on: settings.agtron_enabled,
      },
    ]}
  />
</section>
<section id="queue" class="settings-section">
  <h2>Queue</h2>
  <div class="grid gap-3">
    <SettingToggles
      items={[
        {
          key: "up_next_enabled",
          title: "Up next",
          hint: "Suggests the next bag to open at the top of Queue.",
          on: settings.up_next_enabled,
        },
      ]}
    />
    <SettingsForm initial={{ weekly_grams: settings.weekly_grams }} />
  </div>
</section>
