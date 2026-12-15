<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>
  Price tracking is off until you turn on <strong>Track prices</strong> in <a href={route("/settings/prices")}>Settings, Prices</a>. With it on,
  each bag gets a cost and a cost per 100 g, and Stats and Rewind add spending. Turning it off later keeps what you entered.
</p>

<h2>Orders</h2>
<p>
  An order is one checkout: what your card was charged, from one seller, on one date. You start one from the <strong>Order</strong> field
  when you add a bag, by choosing “New order…”. Shipping, tax and discount are optional.
</p>
<p>Add the other bags from the same order by picking it in the Order field. Recent orders and open boxes are listed there.</p>

<h2>How a bag’s cost is worked out</h2>
<p>A bag’s cost is its share of what the whole order charged, so shipping and tax are spread across the bags too.</p>
<ul>
  <li>If every bag in the order has an <strong>Item price</strong>, the total is split by those prices.</li>
  <li>Otherwise it’s split by weight, so a 250 g bag costs more than a 100 g bag from the same order.</li>
  <li>A box that’s still missing some of its bags keeps their share aside, so the first bags you add don’t look expensive.</li>
</ul>
<p>The order page lists its bags and what each one cost. Open it from the order’s name on a bag page.</p>

<h2>Subscriptions</h2>
<p>
  Set up a subscription in <a href={route("/settings/prices")}>Settings, Prices</a> with its seller, bags per box, price, shipping and
  tax. When you add a bag, pick it under “New box from a subscription” and the price fills in. The box’s price is split across its bags per
  box, the same way as any order.
</p>
<ul>
  <li>Price changes only affect boxes you add afterward.</li>
  <li><strong>Pause</strong> hides a subscription from the Order field without losing its past boxes. Resume brings it back.</li>
  <li>A subscription with boxes can’t be deleted. Pause it instead.</li>
</ul>
