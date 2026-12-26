import type { Family } from "./enums.ts";

/** Common tasting notes by family. Longer ones win, so "Black cherry" is Dark fruit though "Cherry" is Red fruit. */
const NOTES: Record<Family, string> = {
  pink: `Apple blossom, Blossom, Botanical/floral, Chamomile, Cherry blossom, Chrysanthemum, Coffee blossom, Coffee flower, Elderflower, Floral, Flowers, Freesia, Gardenia, Geranium, Hibiscus, Honeysuckle, Jasmine, Lavender, Lilac, Lily, Lily of the valley, Magnolia, Neroli, Orange blossom, Orchid, Osmanthus, Peony, Plumeria, Purple floral, Rose, Rose buttercream, Squash blossom, Violet, White flowers, Wildflowers, Ylang ylang`,
  red: `Candied rhubarb, Cherry, Cranberry, Currant, Pomegranate, Rainier cherry, Raspberry, Raspberry jam, Raspberry juice, Red berries, Red cherry, Red currant, Red fruit, Redcurrant, Rhubarb, Sour cherry, Strawberry, Strawberry yogurt, White strawberry`,
  orange: `Apple, Apple cider, Apple juice, Apricot, Apricot danish, Asian pear, Canned peaches, Chasselas, Dried apricot, Fuji apple, Georgia fuzzy, Green apple, Green grape, Green pear, Honeycrisp apple, Nectarine, Orchard fruit, Peach, Peach ice cream, Peach jam, Peach rings, Peach syrup, Pear, Persimmon, Pink lady apple, Poached pear, Quince, Red apple, Stone fruit, White grape, White nectarine, White peach, Yellow peach`,
  tropical: `Banana, Cantaloupe, Canteloupe, Coconut, Dragon fruit, Green kiwi, Guava, Honeydew, Jackfruit, Kiwi, Lychee, Mango, Mangosteen, Melon, Papaya, Passion fruit, Passionfruit, Pineapple, Plantain, Soursop, Star fruit, Starfruit, Tamarind, Tree tomato, Tropical fruit, Watermelon`,
  yellow: `Bergamot, Blood orange, Calamansi, Citrus, Clementine, Finger lime, Grapefruit, Grapefruit juice, Key lime, Kumquat, Lemon, Lemon curd, Lemon zest, Lemonade, Lime, Lime zest, Limeade, Limoncello, Mandarin, Marmalade, Meyer lemon, Orange, Orange candy, Orange creamsicle, Orange marmalade, Orange zest, Pink grapefruit, Pink lemonade, Pomelo, Rose lemonade, Ruby grapefruit, Satsuma, Strawberry lemonade, Tangelo, Tangerine, Yuzu`,
  green: `Apricot green tea, Basil, Black tea, Chai, Dandelion, Earl grey, Eucalyptus, Green tea, Herbal, Herbs, Hibiscus tea, Jasmine green tea, Jasmine tea, Lemon balm, Lemon tea, Lemon verbena, Lemongrass, Matcha, Milk tea, Mint, Oolong, Oolong tea, Osmanthus oolong, Peach tea, Peppermint, Red tea, Rooibos, Rose hips, Rose tea, Rosemary, Sage, Sencha, Silver needle, Spearmint, Tea, Tealike, Thyme, White tea`,
  purple: `Berries, Berry, Black cherry, Black currant, Blackberry, Blackberry syrup, Blackcurrant, Blueberry, Blueberry cobbler, Boysenberry, Cassis, Concord grape, Dark fruit, Date, Dried cherry, Dried fruit, Elderberry, Fig, Frozen berries, Goji, Gooseberry, Grape, Mixed berries, Mixed-berry jello, Mulberry, Pink icing blueberry, Plum, Plumcot, Pluot, Prune, Purple grape, Raisin, Red grape, Red plum, Yellow fig`,
  sweet: `Brown sugar, Burnt sugar, Butterscotch, Cane sugar, Caramel, Caramelized sugar, Cotton candy, Demerara, Dulce de leche, Honey, Honeycomb, Maple, Maple syrup, Marshmallow, Molasses, Muscovado, Nougat, Panela, Raw honey, Sugar, Sugarcane, Toffee, Treacle, Vanilla, White sugar, Wildflower honey`,
  brown: `Allspice, Almond, Almonds, Anise, Baker's chocolate, Baking spice, Black pepper, Brazil nut, Cacao, Cacao nibs, Cardamom, Cashew, Cedar, Chestnut, Chocolate, Cinnamon, Clove, Cocoa, Cola, Coriander, Dark chocolate, Ginger, Ginger candy, Hazelnut, Licorice, Macadamia, Marzipan, Milk chocolate, Nutmeg, Nuts, Nutty, Peanut, Pecan, Pistachio, Praline, Root beer, Spice, Star anise, Tobacco, Walnut, White chocolate`,
};

/** These have no family of their own, and would drown out a fruit in the same note: "Blueberry wine". */
const NO_FAMILY = "alcohol, beer, boozy, bourbon, brandy, champagne, cider, cocktail, cognac, ferment, fermented, funk, funky, gin, liqueur, port, rum, sangria, sherry, sour beer, vinegar, whiskey, whisky, wine, winey";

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
  ...(Object.entries(NOTES) as [Family, string][]).flatMap(([family, names]) => names.split(", ").map((name) => [key(name), family] as const)),
]);
const LONGEST = Math.max(...[NO_FAMILY, ...Object.values(NOTES)].flatMap((names) => names.split(", ").map((name) => words(name).length)));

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
