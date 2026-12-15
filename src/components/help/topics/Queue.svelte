<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<h2>Up next</h2>
<p>Up next picks from sealed and frozen bags only, since open bags are already in use. With rest windows on, it goes in this order:</p>
<ol>
  <li>Sealed bags past peak</li>
  <li>Sealed bags at peak, the one leaving peak soonest first</li>
  <li>Frozen bags past or at peak</li>
  <li>Sealed bags that are ready, then frozen ones</li>
  <li>Bags still resting, the one closest to Ready first</li>
</ol>
<p>Bags without a rest window come last. With rest windows off, Up next simply picks the most rested bag.</p>

<h2>Weeks of coffee</h2>
<p>
  The “~7 wk of coffee” under the title is the total weight of every bag on hand divided by
  <a href={route("/settings")}>Grams per week</a> (200 g to start). Open bags count at their full weight, since Off Roast doesn’t know how
  much is left, and Grams per week is a number you set, not one learned from what you drink.
</p>

<h2>Sort order</h2>
<p>In All, open bags come first, then sealed, then frozen. The filters keep the same order.</p>
<ul>
  <li><strong>Open:</strong> fading first, then peak ending within a week, then most rested.</li>
  <li>
    <strong>Sealed:</strong> fading first, then peak ending within a week, then at peak, then ready, then the resting bags closest to Ready.
    Bags without a window go last.
  </li>
  <li><strong>Frozen:</strong> most rested first.</li>
</ul>

<h2>Rest windows switch</h2>
<p>
  The switch next to the title only hides rest windows in this browser, and Queue, Board and History share it. To turn them off on every
  device, use <a href={route("/settings/rest")}>Settings, Rest</a>.
</p>
