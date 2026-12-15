<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<h2>Board</h2>
<p>
  The Board lays out your bags in four columns: Sealed, Open, Frozen and Empty. It’s made for bigger screens, so it isn’t in the phone tab
  bar, and below desktop width it shows one column at a time.
</p>
<p>Drag a card to another column to change its state. Each move does the same as the matching bag menu item:</p>
<ul>
  <li>Sealed to Open sets the opened date to today.</li>
  <li>Any column to Empty sets the emptied date to today.</li>
  <li>Open back to Sealed clears the opened date.</li>
  <li>Dropping on Frozen freezes the whole bag. Dragging out of Frozen thaws it first.</li>
</ul>
<p>Every move shows a message with Undo, in case you dropped a bag in the wrong place.</p>
<p>
  On a card, the number is days rested. A muted number means the bag is paused in the freezer, and a test-tube icon means some doses are
  frozen. See <a href={route("/help/freezing")}>Freezing</a>.
</p>

<h2>History</h2>
<p>History lists every bag, finished ones included. Search, or filter by state, roaster, origin, flavor family and more.</p>
<ul>
  <li>
    <strong>Roast</strong> shows the level as a short tag, UL for Ultralight through D for Dark. With Agtron on, the reading follows in
    brackets, as in “UL (112)”.
  </li>
  <li><strong>Rested</strong> is the running count for bags on hand. Finished bags stop counting.</li>
  <li>
    The total at the bottom adds up full bag weights, the same way the Queue does, so it doesn’t know how much is left in an open bag.
  </li>
</ul>
<h2>A bag’s own history</h2>
<p>The bag page keeps a short timeline of the bag, and you can fix any date in it:</p>
<ul>
  <li><strong>Opened</strong>, with how many days it had rested on that day.</li>
  <li><strong>Each freeze</strong>, with its start and end.</li>
  <li>
    <strong>Emptied</strong>, with how many days it was open. Days in the freezer as a whole bag aren’t counted, but days with frozen doses
    are, since you were still drinking from the bag.
  </li>
</ul>
