<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<h2>Dragging on the Board</h2>
<p>Moving a card does the same as the matching bag menu item, so it can change dates:</p>
<ul>
  <li>Sealed to Open sets the opened date to today.</li>
  <li>Open back to Sealed clears the opened date.</li>
  <li>Any column to Empty sets the emptied date to today.</li>
  <li>Onto Frozen freezes the whole bag. Out of Frozen thaws it first. See <a href={route("/help/freezing")}>Freezing</a>.</li>
</ul>
<p>On a card, a muted day count means the bag is paused in the freezer, and a test-tube icon means doses are frozen.</p>

<h2>History</h2>
<ul>
  <li>Under the roast date, the level shows as UL (Ultralight) to D (Dark). With Agtron on, the reading follows in brackets, as in “UL (112)”. With Show roast level off, or no level set, it shows the reading alone, as in “Agtron 112”.</li>
  <li>The weights at the bottom add up full bag weights, like the Queue, so an open bag counts as full.</li>
</ul>

<h2>A bag’s own history</h2>
<ul>
  <li><strong>Opened, rested 52 days:</strong> days rested on the day you opened it.</li>
  <li>
    <strong>Emptied, open 18 days:</strong> days from opening to emptying. Time frozen as a whole bag doesn’t count, but days with frozen
    doses do.
  </li>
</ul>
