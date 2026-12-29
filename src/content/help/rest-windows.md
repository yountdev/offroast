<aside class="help-notice">
<span class="help-notice-icon" data-help-icon="hourglass-bold" aria-hidden="true"></span>
<div>

**Rest windows are rough estimates, not a measure of your coffee.**

They come from roast level and roaster guidance, so a bag can taste great before Ready or after Peak. The only way to know when a coffee is at its best is to taste it. Rest windows are optional and off by default. Turn them on in [Settings, Rest windows](app:/settings/rest).

</div>
</aside>

Windows count days rested, so frozen days don’t count. Fading starts the day after Peak ends. A bag needs a roast date and a roast level to get a window.

Show roast level in [Settings, Bags](app:/settings/bags) only changes what lists and Stats show. Turn it off if your coffees are all roasted to about the same level. The bag form keeps the field either way, since it sets the rest window.

## How is a rest window worked out?

1. **Roast level.** Each level starts from the window below. You can change every number in [Settings, Rest windows](app:/settings/rest). When the bag form fills in a level “Typical for” a roaster, that’s a guess from what the roaster usually does, so check it against the bag.
2. **Agtron.** With Agtron on, a ground reading moves the window up to halfway toward the next lighter or darker level. A reading in the middle of the level’s range changes nothing, and without a roast level it does nothing. Turning Agtron off hides the field and the reading but keeps what you entered.
3. **Roaster or bag rest.** If the bag has its own Rest (days), or its roaster has a minimum rest, that number becomes Ready. Peak stretches or shrinks by the same amount, so a roaster that says 60 days instead of 42 pushes Peak out too. The bag’s own number wins over the roaster’s. A roaster with no minimum (the field shows “Level”) uses the level’s window.
4. **Decaf.** Decaf bags reach every mark sooner, 25% by default. Low-caf bags and bags with their own Rest (days) aren’t shortened.

## What are the default windows?

{{rest-defaults}}

## How do I read the rest bar?

{{embed:bar}}

- A hollow tick means the bag is paused in the freezer.
- Once a bag is fading, the part after Peak turns red.
- Each bar is scaled to its own bag, so tick positions can’t be compared across cards.
- “This week” in a status line means within 7 days. Terracotta means the bag is in the last week of Peak, and red means the bag is fading.
