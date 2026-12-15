<script lang="ts">
  import { route } from "../../../lib/client";
  import { AGTRON_RANGE, DEFAULT_REST_CONFIG, ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../../../shared/rest-window";

  </script>

<aside class="help-callout">
  <p><strong>Rest windows are rough estimates, not a measure of your coffee.</strong></p>
  <p>
    They come from roast level and roaster guidance, so a bag can taste great before Ready or after Peak. The only way to know when a
    coffee is at its best is to taste it. That’s why rest windows start off. Turn them on in
    <a href={route("/settings/rest")}>Settings, Rest</a>.
  </p>
</aside>

<p>A rest window gives each bag three marks, all counted in days rested (frozen days don’t count):</p>
<dl>
  <dt>Ready</dt>
  <dd>When the coffee should start to open up.</dd>
  <dt>Peak</dt>
  <dd>A stretch of days when it’s likely at its best. It’s always a range, never a single day.</dd>
  <dt>Fading</dt>
  <dd>Everything after Peak. The coffee isn’t ruined, but it’s time to drink it.</dd>
</dl>
<p>A bag needs a roast date and a roast level to get a window.</p>

<h2>How a window is worked out</h2>
<ol>
  <li>
    <strong>Roast level.</strong> Each level starts from the window below. You can change every number in
    <a href={route("/settings/rest")}>Settings, Rest</a>.
  </li>
  <li>
    <strong>Agtron.</strong> With Agtron on, a ground reading moves the window up to halfway toward the next lighter or darker level. A
    reading in the middle of the level’s range changes nothing.
  </li>
  <li>
    <strong>Roaster or bag rest.</strong> If the bag has its own Rest (days), or its roaster has a minimum rest, that number becomes Ready.
    Peak stretches or shrinks by the same amount, so a roaster that says 60 days instead of 42 pushes Peak out too. The bag’s own number
    wins over the roaster’s.
  </li>
  <li>
    <strong>Decaf.</strong> Decaf bags reach every mark sooner, 25% by default. Low-caf bags and bags with their own Rest (days) aren’t
    shortened.
  </li>
</ol>
<p>
  The bag page says which of these applied, for example “From H&amp;S’s 40-day rest, adjusted for Agtron 102, shortened for decaf”.
</p>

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
<p>Cards on Queue, Board and History show a thin bar with one line of status under it.</p>
<ul>
  <li>The light band runs from Ready to the end of Peak, and the dark band is Peak.</li>
  <li>The solid tick is today. A hollow tick means the bag is paused in the freezer.</li>
  <li>Once a bag is fading, the part after Peak turns red.</li>
</ul>
<p>Each bar is scaled to its own bag, so compare the status lines, not the positions of the ticks across cards.</p>

<h2>Status lines</h2>
<div class="help-table">
  <table>
    <thead>
      <tr><th scope="col">Status line</th><th scope="col">Meaning</th></tr>
    </thead>
    <tbody>
      <tr class="help-table-group"><th scope="rowgroup" colspan="2">Sealed bags</th></tr>
      <tr><th scope="row">Wait ~3 wk</th><td>Resting, Ready is weeks away</td></tr>
      <tr><th scope="row">Ready this week</th><td>Resting, Ready within 7 days</td></tr>
      <tr><th scope="row">Ready, peak in ~2 wk</th><td>Ready, Peak is weeks away</td></tr>
      <tr><th scope="row">Ready, peak this week</th><td>Ready, Peak within 7 days</td></tr>
      <tr><th scope="row">At peak, open or freeze</th><td>At peak</td></tr>
      <tr><th scope="row">Freeze or open this week</th><td>Peak ends within 7 days</td></tr>
      <tr><th scope="row">Fading, open soon</th><td>Past peak</td></tr>
    </tbody>
    <tbody>
      <tr class="help-table-group"><th scope="rowgroup" colspan="2">Open bags</th></tr>
      <tr><th scope="row">Still resting, ~3 wk</th><td>Opened before Ready</td></tr>
      <tr><th scope="row">Ready, peak in ~2 wk</th><td>Ready, Peak is weeks away</td></tr>
      <tr><th scope="row">At peak</th><td>At peak</td></tr>
      <tr><th scope="row">Peak ending soon</th><td>Peak ends within 7 days</td></tr>
      <tr><th scope="row">Fading, finish soon</th><td>Past peak</td></tr>
    </tbody>
  </table>
</div>
<p>
  A line in terracotta means Peak ends this week. A line in red means the bag is fading. Frozen bags say which stage they were frozen in,
  such as “Frozen at peak”, and never get either color.
</p>

<h2>Turning rest windows on or off</h2>
<p>
  The switch in <a href={route("/settings/rest")}>Settings, Rest</a> applies everywhere. Off, bags show no Ready, Peak or bar, and roaster
  minimums and bag rest days are ignored, though they stay saved.
</p>
<p>
  The Rest windows switch on Queue, Board and History only hides them in the browser you’re using, so you can keep a cleaner view on one
  device.
</p>
