<script lang="ts">
  import SettingsForm from "../SettingsForm.svelte";
  import SettingToggles from "../SettingToggles.svelte";
  import type { Settings } from "../../lib/db/stats";
  let { settings }: { settings: Settings } = $props();
</script>

<section id="tracking" class="settings-section">
  <h2>Tracking</h2>
  <SettingsForm initial={{ weekly_grams: settings.weekly_grams, other_threshold: settings.other_threshold }} />
</section>
<section id="display" class="settings-section">
  <h2>Display</h2>
  <SettingToggles
    items={[
      {
        key: "show_roast_level",
        title: "Show roast level",
        hint: "Shown as UL to D under the roast date on Queue and History, with the Agtron number when there is one, and as a tag on Board cards. Turn it off if your coffees are all roasted to about the same level.",
        on: settings.show_roast_level,
      },
    ]}
  />
</section>
<section id="rewind" class="settings-section">
  <h2>Rewind</h2>
  <SettingToggles
    items={[
      {
        key: "rewind_enabled",
        title: "Yearly Rewind",
        hint: "Your year-in-coffee recap, in the menu each December and on Stats. Turn it off to hide Rewind everywhere.",
        on: settings.rewind_enabled,
      },
    ]}
  />
</section>
<section id="prices" class="settings-section">
  <h2>Prices</h2>
  <SettingToggles
    items={[
      {
        key: "price_tracking",
        title: "Track prices",
        hint: "Record what you paid through orders and subscriptions, see each bag’s cost per 100 g, and add spending to Stats and Rewind. Turning it off hides prices everywhere and keeps what you entered.",
        on: settings.price_tracking,
      },
    ]}
  />
</section>
