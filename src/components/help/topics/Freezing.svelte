<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>
  Freezing pauses a bag’s rest. Days in the freezer don’t count toward days rested, so a bag frozen at day 50 comes out at day 50, however
  long it stayed in.
</p>

<h2>Freeze bag or freeze single doses</h2>
<p>The bag menu offers two ways to freeze an open bag. Sealed bags only have Freeze.</p>
<dl>
  <dt>Freeze bag</dt>
  <dd>The whole bag goes in the freezer. It moves to Frozen, and its rest count pauses.</dd>
  <dt>Freeze single doses</dt>
  <dd>
    For when you split an open bag into frozen doses. The bag stays Open, a test-tube icon marks it, and its rest count pauses. Days
    open keep counting, because you’re still drinking from it.
  </dd>
</dl>
<p>You can only freeze doses from an open bag, and only one freeze runs at a time.</p>

<h2>Thawing</h2>
<p>A frozen bag’s menu has three choices:</p>
<dl>
  <dt>Thaw &amp; open</dt>
  <dd>Ends the freeze and opens the bag. A bag that was already open before freezing keeps its first opened date.</dd>
  <dt>Thaw</dt>
  <dd>
    Ends the freeze and marks the bag Sealed. If you froze the bag after opening it, this clears its opened date. Use Thaw &amp; open to keep
    it.
  </dd>
  <dt>Thaw &amp; finish</dt>
  <dd>Ends the freeze and marks the bag Empty.</dd>
</dl>
<p>For frozen doses, <strong>Thaw doses</strong> ends the freeze and the rest count picks up again.</p>
<p>Every freeze is listed in the History part of the bag page, where you can fix its dates.</p>

<h2>On the Board</h2>
<p>
  A muted day count on a Board card means the bag is paused. The test-tube icon means doses are frozen. Dragging a bag to the Frozen
  column freezes the whole bag. See <a href={route("/help/board-history")}>Board and History</a>.
</p>
