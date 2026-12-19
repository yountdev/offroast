<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<h2>How a bag’s cost is worked out</h2>
<p>A bag’s cost is its share of what the whole order charged, so shipping, tax and discounts are spread across its bags.</p>
<ul>
  <li>If every bag in the order has an <strong>Item price</strong>, the total is split by those prices.</li>
  <li>Otherwise it’s split by weight, so a 250g bag costs more than a 100g bag from the same order.</li>
  <li>A box that’s still missing some of its bags keeps their share aside, so the first bags you add don’t look expensive.</li>
</ul>

<h2>Subscriptions</h2>
<p>
  A subscription in <a href={route("/settings/prices")}>Settings, Prices</a> fills in the box price when you add a bag from it, and the box
  is split across its bags per box like any order.
</p>
<ul>
  <li>Price changes only affect boxes you add afterward.</li>
  <li><strong>Pause</strong> takes a subscription out of the bag form’s Order field. Its past boxes stay.</li>
</ul>
<p>Turning off price tracking hides costs and spending but keeps every price and order you entered.</p>
