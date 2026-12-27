import type { Family } from "./enums.ts";

/** Common tasting notes by family. Longer ones win, so "Black cherry" is Dark fruit though "Cherry" is Red fruit. */
const NOTES: Record<Family, string> = {
  pink: `Apple blossom, Blossom, Botanical/floral, Chamomile, Cherry blossom, Chrysanthemum, Coffee blossom, Coffee flower, Dandelion, Elderflower, Floral, Flowers, Freesia, Gardenia, Geranium, Hibiscus, Honeysuckle, Jasmine, Lavender, Lilac, Lily, Lily of the valley, Magnolia, Neroli, Orange blossom, Orchid, Osmanthus, Peony, Plumeria, Purple floral, Rose, Rose buttercream, Rose lemonade, Squash blossom, Violet, White flowers, Wildflowers, Ylang ylang`,
  red: `Apple, Apple cider, Apple juice, Candied rhubarb, Cherry, Cranberry, Currant, Fuji apple, Goji, Honeycrisp apple, Pink lady apple, Pomegranate, Rainier cherry, Raspberry, Raspberry jam, Raspberry juice, Red apple, Red berries, Red cherry, Red currant, Red fruit, Redcurrant, Rhubarb, Sour cherry, Strawberry, Strawberry lemonade, Strawberry yogurt, Tree tomato, Watermelon, White strawberry`,
  yellow: `Bergamot, Blood orange, Calamansi, Citrus, Clementine, Finger lime, Grapefruit, Grapefruit juice, Key lime, Kumquat, Lemon, Lemon curd, Lemon zest, Lemonade, Lime, Lime zest, Limeade, Limoncello, Mandarin, Marmalade, Meyer lemon, Orange, Orange candy, Orange creamsicle, Orange marmalade, Orange zest, Pink grapefruit, Pink lemonade, Pomelo, Ruby grapefruit, Satsuma, Tangelo, Tangerine, Yuzu`,
  stone: `Apricot, Apricot danish, Canned peaches, Dried apricot, Georgia fuzzy, Nectarine, Peach, Peach ice cream, Peach jam, Peach rings, Peach syrup, Stone fruit, White nectarine, White peach, Yellow peach`,
  tropical: `Banana, Cantaloupe, Canteloupe, Coconut, Dragon fruit, Guava, Jackfruit, Lychee, Mango, Mangosteen, Melon, Papaya, Passion fruit, Passionfruit, Pineapple, Plantain, Soursop, Star fruit, Starfruit, Tamarind, Tropical fruit`,
  green_fruit: `Asian pear, Chasselas, Gooseberry, Green apple, Green fruit, Green grape, Green kiwi, Green melon, Green pear, Green plum, Honeydew, Kiwi, Pear, Poached pear, Quince, White grape`,
  green: `Apricot green tea, Basil, Black tea, Chai, Earl grey, Eucalyptus, Green tea, Herbal, Herbs, Hibiscus tea, Jasmine green tea, Jasmine tea, Lemon balm, Lemon tea, Lemon verbena, Lemongrass, Matcha, Milk tea, Mint, Oolong, Oolong tea, Osmanthus oolong, Peach tea, Peppermint, Red tea, Rooibos, Rose hips, Rose tea, Rosemary, Sage, Sencha, Silver needle, Spearmint, Tea, Tealike, Thyme, White tea`,
  purple: `Berries, Berry, Black cherry, Black currant, Blackberry, Blackberry syrup, Blackcurrant, Blueberry, Blueberry cobbler, Boysenberry, Cassis, Concord grape, Dark fruit, Date, Dried cherry, Dried fruit, Elderberry, Fig, Frozen berries, Grape, Mixed berries, Mixed-berry jello, Mulberry, Pink icing blueberry, Plum, Plumcot, Pluot, Prune, Purple grape, Raisin, Red grape, Red plum, Yellow fig`,
  brown: `Allspice, Almond, Almonds, Anise, Baker's chocolate, Baking spice, Black pepper, Brazil nut, Cacao, Cacao nibs, Cardamom, Cashew, Cedar, Chestnut, Chocolate, Cinnamon, Clove, Cocoa, Cola, Coriander, Dark chocolate, Ginger, Ginger candy, Hazelnut, Licorice, Macadamia, Marzipan, Milk chocolate, Nutmeg, Nuts, Nutty, Peanut, Pecan, Pistachio, Praline, Root beer, Spice, Star anise, Tobacco, Walnut, White chocolate`,
  sweet: `Brown sugar, Burnt sugar, Butterscotch, Cane sugar, Caramel, Caramelized sugar, Cotton candy, Demerara, Dulce de leche, Honey, Honeycomb, Maple, Maple syrup, Marshmallow, Molasses, Muscovado, Nougat, Panela, Raw honey, Sugar, Sugarcane, Toffee, Treacle, Vanilla, White sugar, Wildflower honey`,
};

/** These have no family of their own, and would drown out a fruit in the same note: "Blueberry wine". */
const NO_FAMILY =
  "alcohol, beer, boozy, bourbon, brandy, champagne, cider, cocktail, cognac, ferment, fermented, funk, funky, gin, liqueur, port, rum, sangria, sherry, sour beer, vinegar, whiskey, whisky, wine, winey";

/** Only has to treat a name and its plural alike, so "Hibiscus" can lose its s too. */
const singular = (word: string) => {
  if (word.length < 4 || word.endsWith("ss")) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/[iu]ses$/.test(word)) return word.slice(0, -3);
  if (/(ch|sh|x|ss|o)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") ? word.slice(0, -1) : word;
};

const words = (name: string) =>
  name
    .normalize("NFKC")
    // The wine, which is only told apart from the flower by its accent.
    .replace(/(?<!\p{L})rosés?(?!\p{L})/giu, "wine")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(singular);

/** Without spaces, so "Lemon grass" and "Lemongrass" are the same. */
const key = (name: string) => words(name).join("");

const KNOWN = new Map<string, Family | null>([
  ...NO_FAMILY.split(", ").map((name) => [key(name), null] as const),
  ...(Object.entries(NOTES) as [Family, string][]).flatMap(([family, names]) =>
    names.split(", ").map((name) => [key(name), family] as const),
  ),
]);
const LONGEST = Math.max(
  ...[NO_FAMILY, ...Object.values(NOTES)].flatMap((names) => names.split(", ").map((name) => words(name).length)),
);

/** The family for a new note, or null when it isn't clear. Every part it knows has to agree, since blank is better than wrong. */
export function noteFamily(name: string): Family | null {
  const parts = words(name);
  const found = new Set<Family | null>();
  for (let i = 0; i < parts.length; ) {
    let size = Math.min(LONGEST, parts.length - i);
    while (size > 0 && !KNOWN.has(parts.slice(i, i + size).join(""))) size--;
    if (size) found.add(KNOWN.get(parts.slice(i, i + size).join(""))!);
    i += size || 1;
  }
  return found.size === 1 ? [...found][0] : null;
}
