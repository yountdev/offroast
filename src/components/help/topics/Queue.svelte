<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>The Queue shows every bag you have on hand: open, sealed and frozen. Empty bags move to History.</p>

<h2>Up next</h2>
<p>
  Up next names the one bag to open after the current one. It only picks from sealed and frozen bags, since open bags are already in
  use. With rest windows on, it goes in this order:
</p>
<ol>
  <li>Sealed bags past peak</li>
  <li>Sealed bags at peak, the one leaving peak soonest first</li>
  <li>Frozen bags past or at peak</li>
  <li>Sealed bags that are ready, then frozen ones</li>
  <li>Bags still resting, the one closest to Ready first</li>
</ol>
<p>The reason in brackets, such as “at peak” or “ready in ~2 wk”, says why it was picked.</p>
<p>
  Bags without a rest window come last. With rest windows off, Up next simply picks the most rested bag and gives no reason. Up next only
  shows in the All view.
</p>

<h2>Weeks of coffee</h2>
<p>
  The line under the title reads something like “6 bags / 1.4 kg / ~7 wk of coffee”. The weeks are the total weight of every bag on
  hand divided by your <a href={route("/settings")}>Grams per week</a> setting, which starts at 200 g.
</p>
<p>
  It’s a rough guide. Open bags count at their full weight, since Off Roast doesn’t track how much is left in a bag, and Grams per week
  is a number you set, not one learned from what you drink.
</p>

<h2>How bags are sorted</h2>
<p>In All, open bags come first, then sealed, then frozen.</p>
<ul>
  <li><strong>Open:</strong> fading bags first, then bags whose peak ends within a week, then the most rested.</li>
  <li>
    <strong>Sealed:</strong> by readiness. Fading first, then bags whose peak ends within a week, then at peak, then ready, then the
    resting bags closest to Ready. Bags without a window go last.
  </li>
  <li><strong>Frozen:</strong> most rested first.</li>
</ul>
<p>The Open, Sealed and Frozen filters keep the same order within each group.</p>

<h2>Rest windows switch</h2>
<p>
  The Rest windows switch next to the title hides rest windows in this browser only. It’s handy for a quick, uncluttered look. To turn
  rest windows on or off on every device, use <a href={route("/settings/rest")}>Settings, Rest</a>. Queue, Board and History share the
  switch.
</p>
<p>For what the bars and lines on each card mean, see <a href={route("/help/rest-windows")}>Rest windows</a>.</p>
