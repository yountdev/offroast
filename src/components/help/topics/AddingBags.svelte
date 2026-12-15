<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>Only a name is required. A few other fields are worth filling in, because they drive the rest count and the rest window.</p>

<h2>The fields that matter most</h2>
<dl>
  <dt>Roast date</dt>
  <dd>Days rested count from here. Without it, a bag has no rest count and no rest window.</dd>
  <dt>Roaster</dt>
  <dd>
    For roasters Off Roast knows, picking one fills in a typical roast level, and the hint says “Typical for” the roaster. That’s a guess from
    what the roaster usually does, so change it if the bag says something else. A roaster’s minimum rest, set in
    <a href={route("/settings/roasters")}>Settings, Roasters</a>, also feeds the rest window.
  </dd>
  <dt>Roast level</dt>
  <dd>Picks the rest window, from Ultralight to Dark. With no level, the bag has no rest window.</dd>
  <dt>State</dt>
  <dd>Most new bags are Sealed. Tick <strong>Freeze on arrival</strong> to put a new bag straight in the freezer, starting today.</dd>
</dl>

<h2>More details</h2>
<dl>
  <dt>Caffeine</dt>
  <dd>
    Regular, Decaf or Low-caf. Decaf bags reach Ready and Peak sooner (25% by default). Low-caf bags use the regular window.
  </dd>
  <dt>Agtron (ground)</dt>
  <dd>
    Only shows when Agtron is on in <a href={route("/settings")}>Settings, General</a>. A ground Agtron reading moves the window a little
    lighter or darker within the roast level. It does nothing without a roast level.
  </dd>
  <dt>Rest (days)</dt>
  <dd>
    Only for a bag that says how long to rest it. The number becomes this bag’s Ready day, and Peak moves out with it. It overrides the
    roaster’s minimum and skips the decaf adjustment, since the roaster already allowed for it.
  </dd>
  <dt>Order</dt>
  <dd>
    Only shows when price tracking is on. Pick an order or subscription box so the bag gets its share of the cost. See
    <a href={route("/help/prices")}>Prices and orders</a>.
  </dd>
</dl>
<p>Everything else, like origin, process, variety and tasting notes, is for your own records and the charts on Stats.</p>
