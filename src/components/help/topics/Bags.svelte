<script lang="ts">
  import { route } from "../../../lib/client";
</script>

<p>Every bag in Off Roast is in one of four states. The state decides where a bag shows up and which dates it keeps.</p>

<dl>
  <dt>Sealed</dt>
  <dd>Unopened and resting. Sealed bags are the ones Up next picks from.</dd>
  <dt>Open</dt>
  <dd>You’re drinking it. Opening a sealed bag sets its opened date to today.</dd>
  <dt>Frozen</dt>
  <dd>In the freezer. The rest count pauses until you thaw it. See <a href={route("/help/freezing")}>Freezing</a>.</dd>
  <dt>Empty</dt>
  <dd>Finished. Marking a bag empty sets its emptied date to today, and the bag moves to History.</dd>
</dl>

<h2>Dates change with the state</h2>
<p>The bag menu and the Board change these dates for you:</p>
<ul>
  <li><strong>Open</strong> on a sealed bag sets the opened date to today.</li>
  <li><strong>Mark empty</strong> sets the emptied date to today.</li>
  <li><strong>Reopen</strong> on an empty bag clears the emptied date and keeps the opened date.</li>
  <li><strong>Mark sealed</strong> clears both the opened and emptied dates. Use it to undo an Open you didn’t mean.</li>
</ul>
<p>You can set any of these dates by hand when you edit a bag. Dates you type win over the ones a state change would set.</p>

<h2>Days rested</h2>
<p>
  Days rested counts the days from the roast date to today, minus every day the bag spent frozen. That includes single doses you
  froze after opening. On a computer, hover over the number to see how many frozen days were taken off.
</p>
<p>A bag with no roast date has no rest count, and no rest window either.</p>
<p>Once a bag is empty, its bag page shows how long it had rested on the day you finished it.</p>
