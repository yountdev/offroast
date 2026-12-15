<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<h2>Opening and finishing</h2>
<dl>
  <dt>Rest at opening</dt>
  <dd>Days rested on the day each bag was opened, not counting frozen days.</dd>
  <dt>Days to finish</dt>
  <dd>Days from opening to emptying, for finished bags. Time frozen as a whole bag doesn’t count.</dd>
</dl>
<p>Each needs at least 2 bags before it appears.</p>

<h2>Charts</h2>
<ul>
  <li>
    A bag with two processes counts once under each, so counts can add up to more than your number of bags, and a donut’s percentages are
    shares of tags, not of bags.
  </li>
  <li>Bags without an origin, process or variety are left out of that chart.</li>
  <li>
    Roasters with only a few bags go behind “Show more roasters”. The cutoff is the
    <a href={route("/settings")}>Roasters chart cutoff</a> setting, 2 bags to start.
  </li>
</ul>

<h2>Spending</h2>
<p>
  Spending covers the current year by order date, and only appears with price tracking on. Every number includes shipping and tax, because
  each bag’s cost does. See <a href={route("/help/prices")}>Prices and orders</a>.
</p>
<ul>
  <li><strong>Best value</strong> is the bag with the lowest cost per 100 g.</li>
  <li><strong>Shipping and tax</strong>, in the subscription and one-off comparison, is the share of spending that went to them.</li>
</ul>
