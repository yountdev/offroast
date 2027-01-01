<aside class="help-notice">
<span class="help-notice-icon" data-help-icon="money" aria-hidden="true"></span>
<div>

**Price tracking is optional and off by default.**

Until you turn on Track prices in [Settings, Prices](app:/settings/prices), Off Roast shows no cost per bag and no spending in Stats or Rewind. Turning it off again hides costs and spending but keeps every price and order you entered.

</div>
</aside>

## How is a bag’s cost worked out?

A bag’s cost is its share of what the whole order charged, so shipping, tax and discounts are spread across its bags.

- If every bag in the order has an **Item price**, the total is split by those prices.
- Otherwise it’s split by weight, so a 250g bag costs more than a 100g bag from the same order.
- A box that’s still missing some of its bags keeps their share aside, so the first bags you add don’t look expensive.

## How do subscriptions work?

A subscription in [Settings, Prices](app:/settings/prices) fills in the box price when you add a bag from it, and the box is split across its bags per box like any order.

- Price changes only affect boxes you add afterward.
- **Pause** takes a subscription out of the bag form’s Order field. Its past boxes stay.

## How does account currency work?

Choose your account currency in [Settings, Prices](app:/settings/prices). Off Roast uses it across order forms, bag costs, Stats, and Rewind, and shares it with the iOS app.

- Switching between currencies with the same decimal places (such as USD and EUR) keeps every amount as-is and updates the symbol.
- Switching between two-decimal currencies (such as USD) and zero-decimal currencies (such as JPY or KRW) rescales saved prices to keep their face value rather than converting by exchange rate.
- Moving to a zero-decimal currency rounds fractional cents to the nearest whole unit (for example, $32.50 becomes ¥33), and moving back to a two-decimal currency keeps those whole amounts (for example, ¥2,000 becomes $2,000.00).

