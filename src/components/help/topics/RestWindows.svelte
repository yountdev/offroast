<script lang="ts">
  import { route } from "../../../lib/client";
  import { AGTRON_RANGE, DEFAULT_REST_CONFIG, ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../../../shared/rest-window";
</script>

<aside class="help-callout">
  <p><strong>Rest windows are rough estimates, not a measure of your coffee.</strong></p>
  <p>
    They come from roast level and roaster guidance, so a bag can taste great before Ready or after Peak. The only way to know when a
    coffee is at its best is to taste it. Rest windows are off by default. Turn them on in
    <a href={route("/settings/rest")}>Settings, Rest</a>.
  </p>
</aside>

<p>
  Windows count days rested, so frozen days don’t count. Fading starts the day after Peak ends. A bag needs a roast date and a roast level to
  get a window.
</p>
<p>
  Show roast level in <a href={route("/settings")}>Settings, General</a> only changes what lists and Stats show. Turn it off if your
  coffees are all roasted to about the same level. The bag form keeps the field either way, since it sets the rest window.
</p>

<h2>How a window is worked out</h2>
<ol>
  <li>
    <strong>Roast level.</strong> Each level starts from the window below. You can change every number in
    <a href={route("/settings/rest")}>Settings, Rest</a>. When the bag form fills in a level “Typical for” a roaster, that’s a guess from
    what the roaster usually does, so check it against the bag.
  </li>
  <li>
    <strong>Agtron.</strong> With Agtron on, a ground reading moves the window up to halfway toward the next lighter or darker level. A
    reading in the middle of the level’s range changes nothing, and without a roast level it does nothing. Turning Agtron off hides the
    field and the reading but keeps what you entered.
  </li>
  <li>
    <strong>Roaster or bag rest.</strong> If the bag has its own Rest (days), or its roaster has a minimum rest, that number becomes Ready.
    Peak stretches or shrinks by the same amount, so a roaster that says 60 days instead of 42 pushes Peak out too. The bag’s own number
    wins over the roaster’s. A roaster with no minimum (the field shows “Level”) uses the level’s window.
  </li>
  <li>
    <strong>Decaf.</strong> Decaf bags reach every mark sooner, 25% by default. Low-caf bags and bags with their own Rest (days) aren’t
    shortened.
  </li>
</ol>
<div class="help-table help-table-numbers">
  <table>
    <caption>Default windows, in days rested</caption>
    <thead>
      <tr><th scope="col">Roast level</th><th scope="col">Ready</th><th scope="col">Peak</th><th scope="col">Agtron</th></tr>
    </thead>
    <tbody>
      {#each ROAST_LEVELS as level}
        {@const w = DEFAULT_REST_CONFIG.windows[level]}
        <tr>
          <th scope="row">{ROAST_LEVEL_LABEL[level]}</th>
          <td>{w.ready}</td>
          <td>{w.peak_start} to {w.peak_end}</td>
          <td>{AGTRON_RANGE[level][0]} to {AGTRON_RANGE[level][1]}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<h2>Reading the bar</h2>
<ul>
  <li>A hollow tick means the bag is paused in the freezer.</li>
  <li>Once a bag is fading, the part after Peak turns red.</li>
  <li>Each bar is scaled to its own bag, so tick positions can’t be compared across cards.</li>
  <li>“This week” in a status line means within 7 days. Terracotta means the bag is in the last week of Peak, and red means the bag is fading.</li>
</ul>
