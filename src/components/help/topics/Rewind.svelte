<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>Rewind is a recap of your year in coffee: how much you got through, your favorite roasters, origins and flavors, and a few standout bags.</p>

<h2>When it shows</h2>
<ul>
  <li>From December 1 to January 15, Rewind is in the menu at the top. On phones it’s only there in December.</li>
  <li>On a computer, hide it for the season with the x that appears when you point at it. It stays on the Stats page.</li>
  <li>The rest of the year, past years are on the Stats page.</li>
  <li>To hide Rewind everywhere, turn off <strong>Yearly Rewind</strong> in <a href={route("/settings")}>Settings, General</a>.</li>
</ul>

<h2>Which year a bag counts in</h2>
<p>
  A bag counts in the year of its roast date. A bag with no roast date counts in the year you added it. When you bought it or drank it
  doesn’t matter, so a bag roasted on December 28 and opened in February belongs to the earlier year.
</p>

<h2>What the numbers mean</h2>
<dl>
  <dt>Est. cups (15 g)</dt>
  <dd>The year’s total bag weight divided by 15 g, a typical single cup.</dd>
  <dt>Active months and Active pace</dt>
  <dd>Months with at least one bag, and the average number of bags in those months.</dd>
  <dt>Peak month</dt>
  <dd>The month with the most bags, counted by roast date.</dd>
  <dt>Busiest roast day</dt>
  <dd>The roast date shared by the most bags, usually one big order.</dd>
  <dt>Most patient rest and Average rest (on hand)</dt>
  <dd>Use today’s days rested, so they only look at bags you still have. A finished bag can’t win.</dd>
</dl>
<p>Spending shows in Rewind only when price tracking is on.</p>
