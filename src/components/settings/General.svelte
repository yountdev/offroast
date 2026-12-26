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
        key: "coffee_name_enabled",
        title: "Coffee name",
        hint: "Adds a Name field to bags. Turn it off to identify bags by origin, process, and variety.",
        on: settings.coffee_name_enabled,
      },
      {
        key: "up_next_enabled",
        title: "Up next",
        hint: "Suggests the next bag to open at the top of Queue.",
        on: settings.up_next_enabled,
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
          : "Your year-in-coffee recap. It appears once your oldest bag was roasted over a month ago.",
        on: settings.rewind_enabled,
      },
    ]}
  />
</section>
<section id="keyboard" class="settings-section">
  <h2>Keyboard</h2>
  <SettingToggles
    items={[
      {
        key: "keyboard_shortcuts_enabled",
        title: "Keyboard shortcuts",
        hint: "Use n to add a bag, o to jump to Up next, / to search, and Space to advance Rewind.",
        on: settings.keyboard_shortcuts_enabled,
      },
    ]}
  />
</section>
