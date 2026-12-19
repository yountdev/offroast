<script lang="ts">
  import SettingsForm from "../SettingsForm.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import type { Settings } from "../../lib/db/stats";
  let { settings, rewindOn = true }: { settings: Settings; rewindOn?: boolean } = $props();
</script>

<section id="brewing" class="settings-section">
  <h2>Brewing</h2>
  <SettingsForm initial={{ weekly_grams: settings.weekly_grams }} />
</section>
<section id="display" class="settings-section">
  <h2>Display</h2>
  <SettingToggles
    items={[
      {
        key: "show_roast_level",
        title: "Show roast level",
        hint: "Shown as UL to D on Queue, History and Board, and as a chart in Stats. Turn it off if your coffees are all roasted to about the same level. The bag form keeps the field, since it sets the rest window.",
        on: settings.show_roast_level,
      },
      {
        key: "agtron_enabled",
        title: "Agtron",
        hint: "Adds a ground Agtron field to bags, shows the reading on Queue, History and Board, and uses it to nudge the rest window. Turning it off keeps what you entered.",
        on: settings.agtron_enabled,
      },
    ]}
  />
</section>
<section id="charts" class="settings-section">
  <h2>Charts</h2>
  <SettingsForm initial={{ other_threshold: settings.other_threshold }} />
</section>
<section id="rewind" class="settings-section">
  <h2>Rewind</h2>
  <SettingToggles
    items={[
      {
        key: "rewind_enabled",
        title: "Yearly Rewind",
        hint: rewindOn
          ? "Your year-in-coffee recap, in the menu each December and on Stats. Turn it off to hide Rewind everywhere."
          : "Your year-in-coffee recap, in the menu each December and on Stats. It shows up once your oldest bag was roasted more than a month ago. Turn it off to keep it hidden after that.",
        on: settings.rewind_enabled,
      },
    ]}
  />
</section>
