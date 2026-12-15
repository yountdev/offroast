<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>
  Settings apply on every device you sign in on. When you turn a feature off, it disappears everywhere it shows, and anything you entered
  for it stays saved for when you turn it back on.
</p>

<h2><a href={route("/settings")}>General</a></h2>
<dl>
  <dt>Grams per week</dt>
  <dd>
    How much coffee you usually get through in a week, 200 g to start. It’s only used for the weeks of coffee estimate on the Queue, and it
    doesn’t change on its own.
  </dd>
  <dt>Show roast level</dt>
  <dd>
    Shows the level as a short tag (UL to D) on Queue, Board and History, as a filter in History, and as a chart on Stats. The bag form
    keeps the field even when it’s off, because the level sets the rest window.
  </dd>
  <dt>Agtron</dt>
  <dd>
    Off to start. Adds a ground Agtron field to bags, shows the reading next to the roast level, and uses it to fine-tune the rest window.
  </dd>
  <dt>Roasters chart cutoff</dt>
  <dd>Roasters with this many bags or fewer go behind “Show more roasters” on Stats. 0 shows every roaster.</dd>
  <dt>Yearly Rewind</dt>
  <dd>Turn it off to hide Rewind everywhere. See <a href={route("/help/rewind")}>Rewind</a>.</dd>
</dl>

<h2><a href={route("/settings/rest")}>Rest</a></h2>
<dl>
  <dt>Use rest windows</dt>
  <dd>Off to start. Turns Ready, Peak and the rest bars on or off everywhere.</dd>
  <dt>Decaf rests sooner</dt>
  <dd>How much sooner decaf reaches each mark, 25% to start. It doesn’t apply to low-caf, or to bags with their own rest days.</dd>
  <dt>Ready and peak by roast level</dt>
  <dd>Ready, Peak start and Peak end for each roast level. Reset to defaults puts back the numbers listed in Rest windows.</dd>
</dl>
<p>See <a href={route("/help/rest-windows")}>Rest windows</a> for how these fit together.</p>

<h2><a href={route("/settings/prices")}>Prices</a></h2>
<p>
  Track prices turns on costs and spending. With it on, you can set up subscriptions and see your orders here. See
  <a href={route("/help/prices")}>Prices and orders</a>.
</p>

<h2>Lists</h2>
<p>
  Roasters, Origins, Processes, Varieties and Tasting notes. Select an entry to rename it, or merge two spellings of the same thing. Merging
  updates every bag that used either one.
</p>
<ul>
  <li>
    <strong>Roasters</strong> also hold each roaster’s minimum rest in days. When it’s empty, the field shows “Level”, which means bags from
    that roaster use their roast level’s window.
  </li>
  <li><strong>Tasting notes</strong> each belong to a flavor family, which sets the note’s color and where it counts on Stats.</li>
</ul>
