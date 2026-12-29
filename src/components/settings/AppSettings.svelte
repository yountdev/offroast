<script lang="ts">
  import SettingsForm from "../SettingsForm.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import type { Settings } from "../../lib/db/stats";
  let { settings, rewindOn = true }: { settings: Settings; rewindOn?: boolean } = $props();
</script>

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
<section id="charts" class="settings-section">
  <h2>Charts</h2>
  <SettingsForm initial={{ other_threshold: settings.other_threshold }} />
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
