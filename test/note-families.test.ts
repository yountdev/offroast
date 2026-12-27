import { describe, expect, it } from "vitest";
import { noteFamily } from "../src/shared/note-families";

describe("families for new tasting notes", () => {
  it.each([
    ["Jasmine", "pink"],
    ["Strawberry", "red"],
    ["White grape", "green_fruit"],
    ["Peach", "stone"],
    ["Watermelon", "red"],
    ["Rose lemonade", "pink"],
    ["Mango", "tropical"],
    ["Orange", "yellow"],
    ["Black tea", "green"],
    ["Lemon balm", "green"],
    ["Red grape", "purple"],
    ["Honey", "sweet"],
    ["Dark chocolate", "brown"],
  ])("knows %s", (name, family) => expect(noteFamily(name)).toBe(family));

  it.each([
    ["  BLUEBERRY ", "purple"],
    ["Peaches", "stone"],
    ["Hazelnuts", "brown"],
    ["Wild blueberry", "purple"],
    ["Blueberry-jam", "purple"],
  ])("ignores capitals, plurals and words it doesn't know in %j", (name, family) =>
    expect(noteFamily(name)).toBe(family),
  );

  it.each([
    ["Kiwis", "green_fruit"],
    ["Mangoes", "tropical"],
    ["Hibiscuses", "pink"],
    ["Citruses", "yellow"],
    ["Rosehip", "green"],
    ["Lemon grass", "green"],
    ["Lemon-grass", "green"],
    ["Rose mary", "green"],
    ["Pine apple", "tropical"],
    ["Straw berries", "red"],
    ["Blackcherry", "purple"],
    ["Butter scotch", "sweet"],
  ])("knows %j however it's split or made plural", (name, family) => expect(noteFamily(name)).toBe(family));

  it("tells rosé wine from the flower", () => {
    for (const name of ["Rosé", "ROSÉ", "Rose\u0301", "Dry rosé", "Rosés"]) expect(noteFamily(name), name).toBeNull();
    for (const name of ["Rose", "Roses", "Rose petals"]) expect(noteFamily(name), name).toBe("pink");
  });

  it("goes by the longest name it knows", () => {
    expect(noteFamily("Cherry")).toBe("red");
    expect(noteFamily("Black cherry jam")).toBe("purple");
    expect(noteFamily("Green apple candy")).toBe("green_fruit");
  });

  it.each([
    "Chocolate covered strawberry",
    "Cherry cola",
    "Blueberry wine",
    "Rum raisin",
    "Funky",
    "Fermented mango",
    "Petrichor",
    "Persimmon",
    "",
    "!?",
  ])("leaves %j blank", (name) => expect(noteFamily(name)).toBeNull());
});
