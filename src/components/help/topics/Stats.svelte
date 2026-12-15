<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>Stats covers every bag you’ve logged, finished ones included, unless a chart says otherwise.</p>

<h2>Opening and finishing</h2>
<dl>
  <dt>Rest at opening</dt>
  <dd>How many days a bag had rested on the day you opened it, not counting frozen days. It covers every bag with an opened date.</dd>
  <dt>Days to finish</dt>
  <dd>Days from opening to emptying, for finished bags. Days frozen as a whole bag don’t count.</dd>
</dl>
<p>Both show the median, the middle value, with the average under it. Each needs at least 2 bags before it appears.</p>

<h2>Bags on hand and roast level</h2>
<p>Bags on hand counts sealed, open and frozen bags. Roast level counts every bag that has one, and says how many don’t.</p>

<h2>Roasters</h2>
<p>
  One bar per roaster, split by state. Roasters with only a few bags go behind “Show more roasters”. How few is the
  <a href={route("/settings")}>Roasters chart cutoff</a> setting, 2 bags by default. Set it to 0 to show them all.
</p>

<h2>Coffees and flavors</h2>
<ul>
  <li>
    Each chart counts bags per tag. A bag with two processes counts once under each, so the counts can add up to more than your number of
    bags, and a donut’s percentages are shares of tags, not of bags.
  </li>
  <li>Bags without an origin, process or variety are left out of that chart.</li>
  <li>
    Origins and Processes can show as a donut or as bars. With more than six, the donut keeps the top five and groups the rest into one
    “other” slice. Click that slice, tap it twice, or use its legend row to switch to bars and see them all.
  </li>
  <li>Tap or click a slice to highlight it. Charts don’t open other pages.</li>
  <li>Flavor families come from your tasting notes. Each note’s family is set in <a href={route("/settings/notes")}>Settings, Tasting notes</a>.</li>
</ul>

<h2>Spending</h2>
<p>
  Spending only appears when price tracking is on. It covers the current year, by order date. See
  <a href={route("/help/prices")}>Prices and orders</a> for how each bag’s cost is worked out.
</p>
<dl>
  <dt>Spent</dt>
  <dd>What your orders this year charged in total, shipping and tax included.</dd>
  <dt>Average per 100 g</dt>
  <dd>Spending spread over the weight of every priced bag, so shipping and tax are part of it.</dd>
  <dt>Best value</dt>
  <dd>The bag with the lowest cost per 100 g.</dd>
  <dt>Shipping and tax</dt>
  <dd>In the subscription versus one-off comparison, the share of spending that went to shipping and tax.</dd>
</dl>
