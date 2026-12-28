// Builds the demo collection: scripts/data/demo/seed.sql and pricing.sql, plus one bag image per bag.
// Usage: npm install --no-save sharp && node scripts/demo/seed.mjs
// Then replace src/demo/seed.sql and pricing.sql with the new files, and public/demo-bags/ with the images folder.
// Images already in public/demo-bags are kept, since fonts render differently from machine to machine.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { noteFamily } from "../../src/shared/note-families.ts";

const TODAY = "2026-12-13";
const OUT = new URL("../data/demo/", import.meta.url).pathname;
const PUBLISHED = new URL("../../public/demo-bags/", import.meta.url).pathname;

// name, rest_min_days, product url, default grams, label style [background, pouch, ink, accent]
const ROASTERS = {
  Hydrangea: [21, "https://hydrangea.coffee/collections/all", 227, ["#efe6f2", "#f7f3ee", "#3b2a4a", "#9b6fd6"]],
  Sey: [14, "https://www.seycoffee.com/collections/all", 250, ["#e9ecef", "#ffffff", "#111111", "#d9534f"]],
  "H&S": [40, "https://hscoffeeroasters.com/collections/all", 100, ["#e7efe9", "#1f3b2d", "#f2efe6", "#c8a95a"]],
  "Flower Child": [
    14,
    "https://flowerchildcoffee.com/collections/all",
    227,
    ["#fbe9e4", "#f6c9b9", "#5a2a1e", "#e86f4e"],
  ],
  Moonwake: [
    28,
    "https://moonwakecoffeeroasters.com/collections/all",
    200,
    ["#e4e8f3", "#202a44", "#e9e4d8", "#9fb3e0"],
  ],
  "Rogue Wave": [21, "https://roguewavecoffee.ca/collections/all", 250, ["#e3f0f1", "#ffffff", "#0f3d44", "#2a9d8f"]],
  Onyx: [10, "https://onyxcoffeelab.com/collections/coffee", 284, ["#ececec", "#151515", "#f4f4f4", "#b08d57"]],
  "Tim Wendelboe": [14, "https://www.timwendelboe.no", 250, ["#f1eee8", "#d9cdb8", "#2b2621", "#2b2621"]],
  DAK: [14, "https://www.dakcoffeeroasters.com", 250, ["#fff3d6", "#ffd23f", "#1a1a1a", "#ff5a36"]],
  "La Cabra": [14, "https://lacabra.dk", 250, ["#f3f1ec", "#ffffff", "#1c1c1c", "#8c8c8c"]],
  "Coffee Collective": [10, "https://coffeecollective.dk", 250, ["#e9efe6", "#f7f7f2", "#21331f", "#6b8f5e"]],
  Subtext: [14, "https://www.subtext.coffee/collections/all", 250, ["#efeae2", "#e5dccd", "#2a2622", "#c2452d"]],
  April: [14, "https://www.aprilcoffeeroasters.com", 250, ["#eef0f6", "#ffffff", "#1f2a5c", "#1f2a5c"]],
  Manhattan: [14, "https://manhattancoffeeroasters.com", 250, ["#f4f1ea", "#ffffff", "#111111", "#c9a227"]],
  Prodigal: [21, "https://getprodigal.com/collections/all", 227, ["#eaf0ea", "#2e4a3a", "#f1ede4", "#e3b448"]],
  Shoebox: [30, "https://shoebox.coffee/collections/all", 125, ["#f2ece3", "#c9a77c", "#2a1f14", "#2a1f14"]],
  XLIII: [45, "https://xliiicoffee.com", 100, ["#e8e8e8", "#0d0d0d", "#f0f0f0", "#d4af37"]],
  "Bean’s Beans": [60, "https://beansbeans.coffee/collections/all", 100, ["#fdf0e6", "#ffffff", "#3a2a1a", "#f08a24"]],
  "Black & White": [
    10,
    "https://www.blackwhiteroasters.com/collections/all",
    340,
    ["#f0f0f0", "#ffffff", "#000000", "#000000"],
  ],
  Passenger: [10, "https://www.passengercoffee.com/collections/all", 340, ["#ece9e2", "#2b3a55", "#f3eee2", "#e0a96d"]],
  Heart: [10, "https://www.heartroasters.com/collections/all", 340, ["#f6e9e9", "#ffffff", "#7a1f2b", "#c0392b"]],
  "Counter Culture": [7, "https://counterculturecoffee.com", 340, ["#eef2f6", "#ffffff", "#1d3557", "#e76f51"]],
  "Square Mile": [10, "https://shop.squaremilecoffee.com", 350, ["#f2efe8", "#f9f6ee", "#222222", "#d1495b"]],
  Dayglow: [14, "https://dayglow.coffee/collections/all", 227, ["#fff0f5", "#ff8fb1", "#2b1430", "#fff27a"]],
  "Proud Mary": [14, "https://proudmarycoffee.com/collections/all", 250, ["#efe9f5", "#ffffff", "#2d1b46", "#7b4fa0"]],
  Olympia: [7, "https://www.olympiacoffee.com/collections/all", 340, ["#eae6df", "#b8875a", "#1f1a14", "#1f1a14"]],
  Coava: [10, "https://coavacoffee.com/collections/all", 340, ["#ececec", "#ffffff", "#1b1b1b", "#8fa66b"]],
  Hatch: [14, "https://hatchcrafted.com/collections/all", 300, ["#f6f0e3", "#ffffff", "#2c2c2c", "#e8b23a"]],
  Nomad: [14, "https://nomadcoffee.es", 250, ["#f3ede4", "#f2e8d5", "#1f1f1f", "#d1603d"]],
  Glitch: [14, "https://glitchcoffee.com", 100, ["#eeeeee", "#1c1c1c", "#f2f2f2", "#41d3bd"]],
  Kurasu: [14, "https://kurasu.kyoto", 200, ["#f1ede6", "#ffffff", "#2a2a2a", "#b23a48"]],
  Friedhats: [14, "https://friedhats.com", 250, ["#fdf3e1", "#fbd56b", "#2a1e0f", "#e4572e"]],
  "Sweet Bloom": [
    10,
    "https://sweetbloomcoffee.com/collections/all",
    340,
    ["#f0eef6", "#ffffff", "#2f2a4a", "#f2a65a"],
  ],
  "George Howell": [10, "https://www.georgehowellcoffee.com", 227, ["#f2ede4", "#ffffff", "#3d2f1f", "#9a4a1f"]],
  Intelligentsia: [7, "https://www.intelligentsia.com", 340, ["#efece6", "#ffffff", "#1a1a1a", "#b5121b"]],
  Verve: [7, "https://www.vervecoffee.com", 340, ["#e9f2ee", "#ffffff", "#123b2c", "#f4a259"]],
};

// [roaster, name, origin, region, producer, farm, process[], varietals[], notes[], level, agtron, roast_date, state, extra]
// extra: g grams, rest days, open opened_on, frz [start, end|null, from, mode], caf ["decaf"|"low_caf", detail]
const B = [
  [
    "Hydrangea",
    "La Papaya Typica Mejorado",
    "Ecuador",
    "Loja",
    "Juan Peña",
    "Hacienda La Papaya",
    ["Washed"],
    ["Typica Mejorado"],
    ["Lemongrass", "Peach", "Honeysuckle", "Jasmine", "Honey", "Mango"],
    "extralight",
    112,
    "2026-01-12",
    "empty",
  ],
  [
    "Hydrangea",
    "Wilton Benitez Pink Bourbon",
    "Colombia",
    "Cauca",
    "Wilton Benitez",
    "Granja Paraíso 92",
    ["Thermal Shock"],
    ["Pink Bourbon"],
    ["Strawberry yogurt", "Rose", "Lychee"],
    "extralight",
    110,
    "2026-03-02",
    "empty",
    { frz: ["2026-03-09", "2026-04-20"] },
  ],
  [
    "Hydrangea",
    "Nano Challa",
    "Ethiopia",
    "Jimma (Gera)",
    "Nano Challa Cooperative",
    "Nano Challa washing station",
    ["Washed"],
    ["Landrace"],
    ["Bergamot", "Apricot", "Jasmine"],
    "extralight",
    114,
    "2026-05-04",
    "empty",
  ],
  [
    "Hydrangea",
    "Finca Deborah Gesha",
    "Panama",
    "Chiriquí (Volcán)",
    "Jamison Savage",
    "Finca Deborah",
    ["Carbonic Maceration"],
    ["Gesha"],
    ["Mango", "Bergamot", "Rose"],
    "extralight",
    116,
    "2026-09-21",
    "frozen",
    { frz: ["2026-09-29", null] },
  ],
  [
    "Hydrangea",
    "Karogoto AA",
    "Kenya",
    "Nyeri",
    "Tekangu FCS",
    "Karogoto Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Red grape", "Hibiscus"],
    "extralight",
    111,
    "2026-11-23",
    "sealed",
  ],
  [
    "Hydrangea",
    "Diego Bermúdez Tabi",
    "Colombia",
    "Cauca (Piendamó)",
    "Diego Bermúdez",
    "Finca El Paraíso",
    ["Thermal Shock"],
    ["Tabi"],
    ["Watermelon", "Lime", "Pineapple"],
    "extralight",
    113,
    "2026-07-14",
    "empty",
  ],
  [
    "Hydrangea",
    "Las Flores Sidra",
    "Colombia",
    "Huila (Acevedo)",
    "Jhoan Vergara",
    "Finca Las Flores",
    ["Anaerobic", "Natural"],
    ["Sidra"],
    ["Passionfruit", "Raspberry", "Dark chocolate"],
    "extralight",
    109,
    "2026-08-25",
    "frozen",
    { open: "2026-10-12", frz: ["2026-10-24", null, "open"] },
  ],
  [
    "Hydrangea",
    "Huila Decaf",
    "Colombia",
    "Huila (La Plata)",
    "La Plata smallholders",
    "Descafecol decaf plant",
    ["Washed"],
    ["Caturra", "Castillo"],
    ["Brown sugar", "Red apple", "Mandarin"],
    "light",
    100,
    "2026-10-12",
    "empty",
    { caf: ["decaf", "Sugarcane EA"] },
  ],

  [
    "Sey",
    "Mesfin Shewafera",
    "Ethiopia",
    "Sidama (Bensa)",
    "Mesfin Shewafera",
    "Bombe washing station",
    ["Washed"],
    ["74158"],
    ["Peach", "Jasmine", "Black tea"],
    "extralight",
    114,
    "2026-02-10",
    "empty",
    { g: 250 },
  ],
  [
    "Sey",
    "Tamiru Tadesse",
    "Ethiopia",
    "Sidama (Bensa)",
    "Tamiru Tadesse",
    "Alo Coffee",
    ["Washed"],
    ["74158"],
    ["Meyer lemon", "Rose", "White tea"],
    "extralight",
    116,
    "2026-04-20",
    "empty",
  ],
  [
    "Sey",
    "Gachatha AA",
    "Kenya",
    "Nyeri",
    "Gachatha FCS",
    "Gachatha Factory",
    ["Washed"],
    ["SL-28", "SL-34", "Batian"],
    ["Blackcurrant", "Pink grapefruit", "Cola"],
    "extralight",
    112,
    "2026-06-08",
    "empty",
  ],
  [
    "Sey",
    "Pepe Jijón Sidra",
    "Ecuador",
    "Imbabura (Intag)",
    "Pepe Jijón",
    "Finca Soledad",
    ["Natural"],
    ["Sidra"],
    ["Strawberry", "Lavender", "Cherry"],
    "extralight",
    110,
    "2026-08-03",
    "empty",
    { frz: ["2026-08-12", "2026-09-20"] },
  ],
  [
    "Sey",
    "Daterra Laurina",
    "Brazil",
    "Cerrado Mineiro",
    "Daterra",
    "Fazenda Boa Vista",
    ["Natural"],
    ["Laurina"],
    ["Sugarcane", "White grape", "Chamomile"],
    "light",
    101,
    "2026-10-05",
    "frozen",
    { frz: ["2026-10-12", null], caf: ["low_caf", "Laurina"] },
  ],
  [
    "Sey",
    "Nestor Lasso Pink Bourbon",
    "Colombia",
    "Huila (Pitalito)",
    "Nestor Lasso",
    "Finca El Diviso",
    ["Washed"],
    ["Pink Bourbon"],
    ["Raspberry", "Lemon", "Rose"],
    "extralight",
    115,
    "2026-11-30",
    "sealed",
  ],
  [
    "Sey",
    "Bukeye",
    "Burundi",
    "Kayanza",
    "Greenco",
    "Bukeye washing station",
    ["Washed"],
    ["Red Bourbon"],
    ["Redcurrant", "Black tea", "Plum"],
    "extralight",
    113,
    "2026-11-09",
    "open",
    { open: "2026-12-02" },
  ],

  [
    "H&S",
    "Kenya Gichathaini",
    "Kenya",
    "Nyeri",
    "Gikanda FCS",
    "Gichathaini Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Rhubarb", "Lime"],
    "ultralight",
    128,
    "2026-03-16",
    "empty",
    { rest: 45 },
  ],
  [
    "H&S",
    "Gesha Village Oma",
    "Ethiopia",
    "Bench Maji",
    "Gesha Village Estate",
    "Oma block",
    ["Washed"],
    ["Gesha"],
    ["Jasmine", "Bergamot", "Peach"],
    "ultralight",
    130,
    "2026-05-25",
    "empty",
    { rest: 50, frz: ["2026-06-01", "2026-08-15"] },
  ],
  [
    "H&S",
    "Campo Hermoso Thermal Shock",
    "Colombia",
    "Quindío",
    "Edwin Noreña",
    "Campo Hermoso",
    ["Thermal Shock"],
    ["Red Bourbon"],
    ["Lychee", "Rose", "Raspberry"],
    "ultralight",
    126,
    "2026-07-27",
    "frozen",
    { rest: 40, frz: ["2026-08-04", null] },
  ],
  [
    "H&S",
    "Bombe Natural",
    "Ethiopia",
    "Sidama (Bombe)",
    "Abiyot Ageze",
    "Bombe washing station",
    ["Natural"],
    ["74158"],
    ["Strawberry", "Mandarin", "Jasmine"],
    "ultralight",
    127,
    "2026-07-27",
    "sealed",
    { rest: 35, frz: ["2026-08-04", "2026-12-10"] },
  ],
  [
    "H&S",
    "Karimikui AA",
    "Kenya",
    "Kirinyaga",
    "Rungeto FCS",
    "Karimikui Factory",
    ["Washed"],
    ["SL-28", "SL-34", "Ruiru 11"],
    ["Blackberry", "Red grape", "Hibiscus"],
    "ultralight",
    129,
    "2026-11-16",
    "sealed",
    { rest: 40 },
  ],

  [
    "Flower Child",
    "Shantawene",
    "Ethiopia",
    "Sidama (Bensa)",
    "Daye Bensa",
    "Shantawene washing station",
    ["Natural"],
    ["Landrace"],
    ["Blueberry", "Strawberry", "Milk chocolate"],
    "light",
    102,
    "2026-01-26",
    "empty",
  ],
  [
    "Flower Child",
    "Mama Cata Gesha",
    "Panama",
    "Chiriquí (Boquete)",
    "Garrido family",
    "Mama Cata",
    ["Natural"],
    ["Gesha"],
    ["Mango", "Jasmine", "Honey"],
    "light",
    104,
    "2026-04-06",
    "empty",
  ],
  [
    "Flower Child",
    "Finca Tamana",
    "Colombia",
    "Huila (Pitalito)",
    "Elías Roa",
    "Finca Tamana",
    ["Washed"],
    ["Caturra"],
    ["Red apple", "Brown sugar", "Orange"],
    "light",
    99,
    "2026-06-22",
    "empty",
  ],
  [
    "Flower Child",
    "Kayon Mountain",
    "Ethiopia",
    "Guji (Shakiso)",
    "Ismael Hassen Aredo",
    "Kayon Mountain Farm",
    ["Natural"],
    ["74110"],
    ["Peach", "Blueberry", "Honey"],
    "light",
    101,
    "2026-08-17",
    "empty",
    { doses: true },
  ],
  [
    "Flower Child",
    "Gatomboya AA",
    "Kenya",
    "Nyeri",
    "Barichu FCS",
    "Gatomboya Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Lemon", "Brown sugar"],
    "light",
    100,
    "2026-10-19",
    "frozen",
    { frz: ["2026-10-27", null] },
  ],
  [
    "Flower Child",
    "Los Yoyos",
    "Honduras",
    "Santa Bárbara",
    "Gilberto Baraona",
    "Finca Los Yoyos",
    ["Washed"],
    ["Pacas"],
    ["Peach", "Honey", "Almonds"],
    "light",
    98,
    "2026-11-30",
    "sealed",
  ],

  [
    "Moonwake",
    "Chelbesa",
    "Ethiopia",
    "Gedeo (Gedeb)",
    "Negusse Debela",
    "Chelbesa washing station",
    ["Washed"],
    ["74110", "74112"],
    ["Lemon", "Jasmine", "Apricot"],
    "extralight",
    117,
    "2026-02-23",
    "empty",
  ],
  [
    "Moonwake",
    "Las Margaritas Sudan Rume",
    "Colombia",
    "Valle del Cauca",
    "Rigoberto Herrera",
    "Las Margaritas",
    ["Natural"],
    ["Sudan Rume"],
    ["Grape", "Cherry", "Cardamom"],
    "extralight",
    115,
    "2026-05-11",
    "empty",
    { frz: ["2026-05-18", "2026-07-02"] },
  ],
  [
    "Moonwake",
    "Kamwangi AA",
    "Kenya",
    "Kirinyaga",
    "New Ngariama FCS",
    "Kamwangi Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Grapefruit juice", "Blackcurrant", "Black tea"],
    "extralight",
    116,
    "2026-07-06",
    "empty",
  ],
  [
    "Moonwake",
    "Huye Mountain",
    "Rwanda",
    "Southern Province (Huye)",
    "David Rubanzangabo",
    "Huye Mountain washing station",
    ["Washed"],
    ["Red Bourbon"],
    ["Red apple", "Lemon", "Black tea"],
    "extralight",
    114,
    "2026-09-28",
    "frozen",
    { open: "2026-11-02", frz: ["2026-11-15", null, "open"] },
  ],
  [
    "Moonwake",
    "Lake Kivu Natural",
    "DR Congo",
    "South Kivu (Kalehe)",
    "Muungano Cooperative",
    "Kalehe washing station",
    ["Natural"],
    ["Red Bourbon"],
    ["Raspberry jam", "Plum", "Cola"],
    "extralight",
    112,
    "2026-11-30",
    "sealed",
  ],

  [
    "Rogue Wave",
    "Urrao Chiroso",
    "Colombia",
    "Antioquia (Urrao)",
    "Carmen Montoya",
    "Finca Buenos Aires",
    ["Washed"],
    ["Chiroso"],
    ["Peach", "Lemongrass", "Honey"],
    "light",
    103,
    "2026-03-30",
    "empty",
  ],
  [
    "Rogue Wave",
    "Gora Kone Natural",
    "Ethiopia",
    "Sidama (Arbegona)",
    "Testi Coffee",
    "Gora Kone washing station",
    ["Natural"],
    ["74158"],
    ["Blueberry", "Peach", "Lavender"],
    "light",
    101,
    "2026-06-01",
    "empty",
  ],
  [
    "Rogue Wave",
    "El Injerto Pacamara",
    "Guatemala",
    "Huehuetenango",
    "Arturo Aguirre",
    "Finca El Injerto",
    ["Washed"],
    ["Pacamara"],
    ["Red grape", "Orange", "Milk chocolate"],
    "light",
    97,
    "2026-07-20",
    "empty",
  ],
  [
    "Rogue Wave",
    "San Ignacio Gesha",
    "Peru",
    "Cajamarca (San Ignacio)",
    "Elvis Morales",
    "Finca El Cedro",
    ["Washed"],
    ["Gesha", "Caturra"],
    ["Mandarin", "Honey", "Orange blossom"],
    "light",
    102,
    "2026-09-07",
    "frozen",
    { frz: ["2026-09-15", null] },
  ],
  [
    "Rogue Wave",
    "Sakaro Natural",
    "Ethiopia",
    "Guji (Hambela)",
    "Ture Waji",
    "Sakaro washing station",
    ["Natural"],
    ["74110"],
    ["Strawberry", "Peach", "Milk chocolate"],
    "light",
    100,
    "2026-11-02",
    "open",
    { open: "2026-11-28", frz: ["2026-12-08", null, "open", "doses"] },
  ],

  [
    "Onyx",
    "Hambela Estate Natural",
    "Ethiopia",
    "Guji (Hambela)",
    "METAD Agricultural",
    "Hambela Estate",
    ["Natural"],
    ["74110"],
    ["Blueberry", "Peach", "Milk chocolate"],
    "medium_light",
    88,
    "2026-01-19",
    "empty",
  ],
  [
    "Onyx",
    "Finca Chelín",
    "Mexico",
    "Chiapas",
    "Fernando Lanza",
    "Finca Chelín",
    ["Washed"],
    ["Bourbon", "Typica"],
    ["Milk chocolate", "Almonds", "Orange"],
    "medium",
    72,
    "2026-04-13",
    "empty",
  ],
  [
    "Onyx",
    "Colombia Decaf",
    "Colombia",
    "Tolima (Planadas)",
    "Planadas smallholders",
    "Various farms",
    ["Washed"],
    ["Caturra", "Castillo"],
    ["Milk chocolate", "Red apple", "Brown sugar"],
    "medium",
    75,
    "2026-07-01",
    "empty",
    { caf: ["decaf", "CO₂"] },
  ],
  [
    "Onyx",
    "Yemen Haraaz",
    "Yemen",
    "Haraaz",
    "Al-Ashwal family",
    "Bani Ismail terraces",
    ["Natural"],
    ["Yemenia"],
    ["Yellow fig", "Cardamom", "Raisin"],
    "medium_light",
    85,
    "2026-09-28",
    "frozen",
    { frz: ["2026-10-05", null] },
  ],

  [
    "Tim Wendelboe",
    "Kieni",
    "Kenya",
    "Nyeri",
    "Mugaga FCS",
    "Kieni Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Lemon", "Sugarcane"],
    "light",
    104,
    "2026-02-02",
    "empty",
  ],
  [
    "Tim Wendelboe",
    "Hamasho",
    "Ethiopia",
    "Sidama (Bensa)",
    "Hamasho outgrowers",
    "Hamasho washing station",
    ["Washed"],
    ["Landrace"],
    ["Lemon", "Apricot", "Bergamot"],
    "light",
    105,
    "2026-05-18",
    "empty",
  ],
  [
    "Tim Wendelboe",
    "El Cedral",
    "Colombia",
    "Huila (Pitalito)",
    "Edier Perdomo",
    "Finca El Cedral",
    ["Washed"],
    ["Caturra"],
    ["Red apple", "Raspberry", "Caramel"],
    "light",
    101,
    "2026-10-26",
    "frozen",
    { open: "2026-11-10", frz: ["2026-11-21", null, "open"] },
  ],

  [
    "DAK",
    "El Paraíso Lychee",
    "Colombia",
    "Cauca (Piendamó)",
    "Diego Bermúdez",
    "Finca El Paraíso",
    ["Double Ferment"],
    ["Castillo"],
    ["Lychee", "Rose", "White grape"],
    "light",
    103,
    "2026-03-09",
    "empty",
  ],
  [
    "DAK",
    "Danche Natural",
    "Ethiopia",
    "Gedeo (Gedeb)",
    "SNAP Specialty",
    "Danche washing station",
    ["Natural"],
    ["74112"],
    ["Blueberry", "Strawberry", "Vanilla"],
    "light",
    102,
    "2026-06-15",
    "empty",
  ],
  [
    "DAK",
    "Limoncillo Javanica",
    "Nicaragua",
    "Matagalpa",
    "Mierisch family",
    "Finca Limoncillo",
    ["Natural"],
    ["Javanica"],
    ["Peach rings", "Cherry", "Cola"],
    "light",
    100,
    "2026-11-23",
    "sealed",
  ],

  [
    "La Cabra",
    "Aricha",
    "Ethiopia",
    "Gedeo (Yirgacheffe)",
    "Tracon Trading",
    "Aricha washing station",
    ["Washed"],
    ["Landrace"],
    ["Lemon", "Peach", "Jasmine"],
    "light",
    105,
    "2026-01-05",
    "empty",
  ],
  [
    "La Cabra",
    "Gitega Hills Natural",
    "Rwanda",
    "Northern Province (Gakenke)",
    "Baho Coffee",
    "Gitega Hills washing station",
    ["Natural"],
    ["Red Bourbon"],
    ["Raspberry", "Hibiscus", "Black tea"],
    "light",
    103,
    "2026-04-27",
    "empty",
  ],
  [
    "La Cabra",
    "Alasitas Gesha",
    "Bolivia",
    "Caranavi",
    "Rodríguez family",
    "Finca Las Alasitas",
    ["Washed"],
    ["Gesha"],
    ["Jasmine", "White peach", "Honey"],
    "light",
    106,
    "2026-09-14",
    "empty",
    { frz: ["2026-09-21", "2026-10-30"] },
  ],

  [
    "Coffee Collective",
    "Fazenda Ambiental Fortaleza",
    "Brazil",
    "Mogiana",
    "Silvia Barretto",
    "Fazenda Ambiental Fortaleza",
    ["Natural"],
    ["Yellow Bourbon"],
    ["Almonds", "Brown sugar", "Orange"],
    "medium_light",
    86,
    "2026-02-16",
    "empty",
  ],
  [
    "Coffee Collective",
    "Las Lajas Black Honey",
    "Costa Rica",
    "Central Valley (Sabanilla)",
    "Oscar & Francisca Chacón",
    "Las Lajas micromill",
    ["Black Honey"],
    ["Caturra", "Red Catuai"],
    ["Cherry", "Brown sugar", "Tamarind"],
    "medium_light",
    87,
    "2026-08-10",
    "empty",
  ],

  [
    "Subtext",
    "Pu'er Natural",
    "China",
    "Yunnan (Pu'er)",
    "Yunnan Coffee Traders",
    "Manlao River farms",
    ["Natural"],
    ["Catimor"],
    ["Plum", "Black tea", "Tamarind"],
    "light",
    102,
    "2026-05-04",
    "empty",
  ],
  [
    "Subtext",
    "Inmaculada Eugenioides",
    "Colombia",
    "Valle del Cauca",
    "Café Inmaculada",
    "Finca Inmaculada",
    ["Natural"],
    ["Eugenioides"],
    ["Sugarcane", "Marshmallow", "White grape"],
    "light",
    104,
    "2026-10-12",
    "frozen",
    { g: 100, frz: ["2026-10-20", null], caf: ["low_caf", "Species (Eugenioides)"] },
  ],

  [
    "April",
    "Gitesi",
    "Rwanda",
    "Western Province (Karongi)",
    "Aime Gahizi",
    "Gitesi washing station",
    ["Washed"],
    ["Red Bourbon"],
    ["Red apple", "Rhubarb", "Black tea"],
    "light",
    103,
    "2026-03-23",
    "empty",
  ],
  [
    "April",
    "Finca Hartmann Honey",
    "Panama",
    "Chiriquí (Santa Clara)",
    "Hartmann family",
    "Finca Hartmann",
    ["Honey"],
    ["Typica"],
    ["Orange", "Honey", "Almonds"],
    "light",
    99,
    "2026-08-31",
    "empty",
  ],

  [
    "Manhattan",
    "Heza",
    "Burundi",
    "Kayanza",
    "Long Miles Coffee Project",
    "Heza washing station",
    ["Washed"],
    ["Red Bourbon"],
    ["Redcurrant", "Hibiscus", "Black tea"],
    "light",
    103,
    "2026-06-29",
    "empty",
  ],
  [
    "Manhattan",
    "Hacienda Sonora Anaerobic",
    "Costa Rica",
    "West Valley (Poás)",
    "Diego Guardia",
    "Hacienda Sonora",
    ["Anaerobic", "Natural"],
    ["Villa Sarchi"],
    ["Strawberry", "Pineapple", "Cola"],
    "light",
    100,
    "2026-11-16",
    "sealed",
  ],

  [
    "Prodigal",
    "La Senda Natural",
    "Guatemala",
    "Acatenango",
    "Arnoldo Pérez",
    "Finca La Senda",
    ["Natural"],
    ["Bourbon"],
    ["Cherry", "Milk chocolate", "Brown sugar"],
    "light",
    98,
    "2026-04-27",
    "empty",
  ],
  [
    "Prodigal",
    "Alishan Typica",
    "Taiwan",
    "Chiayi (Alishan)",
    "Chen Shun-Hsien",
    "Zou Zhou Estate",
    ["Washed"],
    ["Typica"],
    ["Oolong tea", "Honey", "Peach"],
    "light",
    104,
    "2026-10-05",
    "frozen",
    { frz: ["2026-10-13", null] },
  ],

  [
    "Shoebox",
    "Kii AA",
    "Kenya",
    "Kirinyaga",
    "Rungeto FCS",
    "Kii Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Pink grapefruit", "Hibiscus"],
    "ultralight",
    125,
    "2026-05-11",
    "empty",
  ],
  [
    "Shoebox",
    "Nensebo Refisa",
    "Ethiopia",
    "West Arsi (Nensebo)",
    "Refisa smallholders",
    "Refisa washing station",
    ["Washed"],
    ["74158"],
    ["Bergamot", "Lime zest", "White tea"],
    "ultralight",
    127,
    "2026-12-01",
    "sealed",
  ],

  [
    "XLIII",
    "Cerro Azul Gesha",
    "Colombia",
    "Valle del Cauca (Trujillo)",
    "Rigoberto Herrera",
    "Cerro Azul",
    ["Washed"],
    ["Gesha"],
    ["Jasmine", "Bergamot", "White peach"],
    "ultralight",
    131,
    "2026-07-13",
    "frozen",
    { frz: ["2026-07-20", null] },
  ],
  [
    "XLIII",
    "Santa Bárbara Parainema",
    "Honduras",
    "Santa Bárbara",
    "Pedro Moreno",
    "Finca El Cedrón",
    ["Washed"],
    ["Parainema"],
    ["Grapefruit juice", "Peach", "Black tea"],
    "ultralight",
    128,
    "2026-10-26",
    "frozen",
    { frz: ["2026-11-03", null] },
  ],

  [
    "Bean’s Beans",
    "Vilcabamba Sidra",
    "Ecuador",
    "Loja (Vilcabamba)",
    "Fausto Romo",
    "Finca La Florida",
    ["Washed"],
    ["Sidra"],
    ["Rose", "White peach", "Lemon"],
    "ultralight",
    129,
    "2026-08-24",
    "frozen",
    { frz: ["2026-08-31", null] },
  ],
  [
    "Bean’s Beans",
    "Ninga Hill Natural",
    "Burundi",
    "Kayanza",
    "Long Miles Coffee Project",
    "Ninga Hill",
    ["Natural"],
    ["Red Bourbon"],
    ["Raspberry jam", "Plum", "Rose"],
    "ultralight",
    126,
    "2026-11-09",
    "frozen",
    { frz: ["2026-11-16", null] },
  ],

  [
    "Black & White",
    "Mexico Decaf",
    "Mexico",
    "Veracruz (Coatepec)",
    "Coatepec smallholders",
    "Various farms",
    ["Washed"],
    ["Bourbon", "Typica"],
    ["Milk chocolate", "Caramel", "Orange"],
    "medium",
    74,
    "2026-03-02",
    "empty",
    { caf: ["decaf", "Mountain Water"] },
  ],
  [
    "Black & White",
    "El Placer Wush Wush",
    "Colombia",
    "Quindío (Calarcá)",
    "Sebastián Ramírez",
    "Finca El Placer",
    ["Extended Ferment"],
    ["Wush Wush"],
    ["Cherry", "Cinnamon", "Grape"],
    "light",
    98,
    "2026-11-16",
    "open",
    { open: "2026-12-01" },
  ],

  [
    "Passenger",
    "La Bolsa",
    "Guatemala",
    "Huehuetenango",
    "Vides family",
    "Finca La Bolsa",
    ["Washed"],
    ["Bourbon", "Caturra"],
    ["Red apple", "Brown sugar", "Milk chocolate"],
    "medium_light",
    84,
    "2026-02-09",
    "empty",
  ],
  [
    "Passenger",
    "Suke Quto",
    "Ethiopia",
    "Guji (Odo Shakiso)",
    "Tesfaye Bekele",
    "Suke Quto farm",
    ["Washed"],
    ["74110", "74112"],
    ["Lemon", "Peach", "Black tea"],
    "light",
    97,
    "2026-06-22",
    "empty",
  ],

  [
    "Heart",
    "Thiriku",
    "Kenya",
    "Nyeri",
    "Thirikwa FCS",
    "Thiriku Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackcurrant", "Grapefruit juice", "Cola"],
    "light",
    100,
    "2026-04-13",
    "empty",
  ],
  [
    "Heart",
    "Peru Decaf",
    "Peru",
    "Cajamarca",
    "Cenfrocafe",
    "Cenfrocafe member farms",
    ["Washed"],
    ["Typica", "Caturra"],
    ["Milk chocolate", "Red apple", "Brown sugar"],
    "medium",
    70,
    "2026-09-07",
    "empty",
    { caf: ["decaf", "Swiss Water"] },
  ],

  [
    "Counter Culture",
    "Idido",
    "Ethiopia",
    "Gedeo (Yirgacheffe)",
    "Idido Cooperative",
    "Idido washing station",
    ["Washed"],
    ["Landrace"],
    ["Lemon", "Jasmine", "Honey"],
    "medium_light",
    86,
    "2026-01-26",
    "empty",
  ],
  [
    "Counter Culture",
    "La Golondrina",
    "Colombia",
    "Cauca",
    "ORCA cooperative",
    "Member farms in Cauca",
    ["Washed"],
    ["Caturra", "Castillo"],
    ["Milk chocolate", "Red apple", "Caramel"],
    "medium",
    72,
    "2026-05-25",
    "empty",
  ],

  [
    "Square Mile",
    "Fazenda Sertão",
    "Brazil",
    "Sul de Minas (Carmo de Minas)",
    "José Wagner Ribeiro Junqueira",
    "Fazenda Sertão",
    ["Natural"],
    ["Yellow Bourbon"],
    ["Milk chocolate", "Almonds", "Cherry"],
    "medium",
    74,
    "2026-07-06",
    "empty",
  ],

  [
    "Dayglow",
    "Kanzu Natural",
    "Rwanda",
    "Western Province (Nyamasheke)",
    "Muraho Trading Co.",
    "Kanzu washing station",
    ["Natural"],
    ["Red Bourbon"],
    ["Strawberry", "Cola", "Hibiscus"],
    "light",
    100,
    "2026-07-27",
    "empty",
  ],
  [
    "Dayglow",
    "Ratnagiri Estate",
    "India",
    "Karnataka (Chikmagalur)",
    "Ashok Patre",
    "Ratnagiri Estate",
    ["Anaerobic", "Natural"],
    ["SLN 795"],
    ["Tamarind", "Mango", "Cardamom"],
    "medium_light",
    88,
    "2026-11-23",
    "sealed",
  ],

  [
    "Proud Mary",
    "Santa Mónica Anaerobic",
    "Colombia",
    "Quindío (Armenia)",
    "Jairo Arcila",
    "Finca Santa Mónica",
    ["Anaerobic"],
    ["Red Bourbon"],
    ["Mango", "Passionfruit", "Lime"],
    "light",
    101,
    "2026-08-17",
    "empty",
  ],

  [
    "Olympia",
    "Sumatra Gayo",
    "Indonesia",
    "Aceh (Gayo Highlands)",
    "Ketiara Cooperative",
    "Ketiara member farms",
    ["Wet Hulled"],
    ["Ateng", "Tim Tim"],
    ["Dark chocolate", "Cedar", "Molasses"],
    "medium_dark",
    58,
    "2026-03-16",
    "empty",
  ],

  [
    "Coava",
    "Kokebe Hiwot",
    "Ethiopia",
    "Sidama",
    "Kokebe Hiwot smallholders",
    "Kokebe Hiwot washing station",
    ["Washed"],
    ["Landrace"],
    ["Lemon", "Black tea", "Honey"],
    "light",
    98,
    "2026-10-12",
    "empty",
  ],

  [
    "Hatch",
    "Kainantu",
    "Papua New Guinea",
    "Eastern Highlands",
    "Kainantu Coffee Growers",
    "Kainantu washing station",
    ["Washed"],
    ["Arusha", "Typica"],
    ["Red apple", "Brown sugar", "Lime"],
    "medium_light",
    90,
    "2026-06-08",
    "empty",
  ],

  [
    "Nomad",
    "Finca Kilimanjaro",
    "El Salvador",
    "Santa Ana",
    "Aida Batlle",
    "Finca Kilimanjaro",
    ["Washed"],
    ["SL-28"],
    ["Blackberry", "Peach", "Honey"],
    "light",
    98,
    "2026-09-21",
    "frozen",
    { frz: ["2026-09-29", null] },
  ],

  [
    "Glitch",
    "Keramo Anaerobic",
    "Ethiopia",
    "Sidama (Bensa)",
    "Daye Bensa",
    "Keramo washing station",
    ["Anaerobic", "Natural"],
    ["74158"],
    ["Strawberry", "Rose", "Cherry blossom"],
    "light",
    104,
    "2026-10-26",
    "frozen",
    { frz: ["2026-11-05", null] },
  ],

  [
    "Kurasu",
    "Blackburn Estate",
    "Tanzania",
    "Karatu (Ngorongoro)",
    "Fanning family",
    "Blackburn Estate",
    ["Washed"],
    ["Kent", "Bourbon"],
    ["Red apple", "Black tea", "Lemon"],
    "medium_light",
    90,
    "2026-02-23",
    "empty",
  ],

  [
    "Friedhats",
    "Mount Elgon Natural",
    "Uganda",
    "Mount Elgon (Kapchorwa)",
    "Kyagalanyi Coffee",
    "Kapchorwa washing station",
    ["Natural"],
    ["SL-14", "SL-28"],
    ["Plum", "Milk chocolate", "Raspberry"],
    "light",
    100,
    "2026-04-06",
    "empty",
  ],

  [
    "Sweet Bloom",
    "El Socorro",
    "Guatemala",
    "Palencia",
    "Juan Diego de la Cerda",
    "Finca El Socorro",
    ["Washed"],
    ["Bourbon", "Caturra"],
    ["Red grape", "Milk chocolate", "Orange"],
    "medium_light",
    86,
    "2026-07-20",
    "empty",
  ],

  [
    "George Howell",
    "Takesi Typica",
    "Bolivia",
    "Yungas",
    "Iturralde family",
    "Finca Takesi",
    ["Washed"],
    ["Typica"],
    ["Jasmine", "Peach", "Honey"],
    "light",
    102,
    "2026-05-18",
    "empty",
  ],

  [
    "Intelligentsia",
    "El Puente",
    "Honduras",
    "La Paz (Marcala)",
    "Moisés Herrera & Marysabel Caballero",
    "Finca El Puente",
    ["Washed"],
    ["Red Catuai"],
    ["Milk chocolate", "Red apple", "Caramel"],
    "medium",
    72,
    "2026-08-10",
    "empty",
  ],

  [
    "Verve",
    "Kaʻū Honey",
    "Hawaii",
    "Kaʻū",
    "Lorie Obra",
    "Rusty's Hawaiian",
    ["Honey"],
    ["Typica"],
    ["Macadamia", "Brown sugar", "Pineapple"],
    "medium_light",
    84,
    "2026-11-30",
    "open",
    { open: "2026-12-05" },
  ],

  // Second bags for subscription boxes and multi-bag orders (see PRICING below).
  [
    "Shoebox",
    "Duromina",
    "Ethiopia",
    "Jimma (Agaro)",
    "Duromina Cooperative",
    "Duromina washing station",
    ["Washed"],
    ["Landrace"],
    ["Bergamot", "Lemon", "Jasmine"],
    "ultralight",
    126,
    "2026-05-11",
    "empty",
  ],
  [
    "Shoebox",
    "Finca La Soledad Bourbon",
    "Guatemala",
    "Acatenango",
    "Ortiz family",
    "Finca La Soledad",
    ["Washed"],
    ["Bourbon"],
    ["Red apple", "Caramel", "Orange"],
    "ultralight",
    124,
    "2026-12-01",
    "sealed",
  ],
  [
    "Shoebox",
    "Hunkute Natural",
    "Ethiopia",
    "Sidama (Bensa)",
    "Hunkute smallholders",
    "Hunkute washing station",
    ["Natural"],
    ["74158"],
    ["Blueberry", "Strawberry", "Milk chocolate"],
    "ultralight",
    125,
    "2026-09-07",
    "empty",
  ],
  [
    "Shoebox",
    "Gakuyuini AA",
    "Kenya",
    "Kirinyaga",
    "Thirikwa FCS",
    "Gakuyuini Factory",
    ["Washed"],
    ["SL-28", "SL-34"],
    ["Blackberry", "Lime", "Black tea"],
    "ultralight",
    126,
    "2026-09-07",
    "frozen",
    { frz: ["2026-09-14", null] },
  ],
  [
    "H&S",
    "El Vergel Red Bourbon",
    "Colombia",
    "Tolima (Fresno)",
    "Bayter family",
    "Finca El Vergel",
    ["Anaerobic"],
    ["Red Bourbon"],
    ["Raspberry jam", "Cherry blossom", "Lime"],
    "ultralight",
    127,
    "2026-03-16",
    "empty",
    { rest: 42 },
  ],
  [
    "H&S",
    "Banko Gotiti",
    "Ethiopia",
    "Gedeo (Gedeb)",
    "Banko Gotiti smallholders",
    "Banko Gotiti washing station",
    ["Washed"],
    ["Landrace"],
    ["Lemon", "White peach", "Jasmine"],
    "ultralight",
    129,
    "2026-11-16",
    "sealed",
    { rest: 40 },
  ],
  [
    "Rogue Wave",
    "La Palma y El Tucán Gesha",
    "Colombia",
    "Cundinamarca (Zipacón)",
    "La Palma y El Tucán",
    "La Palma y El Tucán",
    ["Natural"],
    ["Gesha"],
    ["Peach", "Bergamot", "Honey"],
    "light",
    103,
    "2026-11-02",
    "frozen",
    { frz: ["2026-11-10", null] },
  ],
  [
    "Moonwake",
    "Sidama Decaf",
    "Ethiopia",
    "Sidama",
    "Sidama smallholders",
    "Various washing stations",
    ["Washed"],
    ["Landrace"],
    ["Peach", "Black tea", "Brown sugar"],
    "light",
    104,
    "2026-11-30",
    "sealed",
    { caf: ["decaf", "Swiss Water"] },
  ],
];

// Deterministic jitter.
let seed = 20261213;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const jitter = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d, n) => new Date(ms(d) + n * 86400000).toISOString().slice(0, 10);
const days = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
const q = (v) =>
  v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
const stamp = (d) =>
  `${d} ${String(jitter(7, 21)).padStart(2, "0")}:${String(jitter(0, 59)).padStart(2, "0")}:${String(jitter(0, 59)).padStart(2, "0")}`;

const roasterIds = new Map(Object.keys(ROASTERS).map((n, i) => [n, i + 1]));
const origins = [...new Set(B.map((b) => b[2]))];
const tags = [];
const tagId = (kind, name) => {
  let i = tags.findIndex((t) => t.kind === kind && t.name === name);
  if (i < 0) i = tags.push({ kind, name, family: kind === "tasting_note" ? noteFamily(name) : null }) - 1;
  if (kind === "tasting_note" && !noteFamily(name)) throw new Error(`No family for ${name}`);
  return i + 1;
};

const bags = [];
const freezes = [];
const bagTags = [];

B.forEach(
  (
    [roaster, name, origin, region, producer, farm, process, varietals, notes, level, agtron, roast, state, x = {}],
    i,
  ) => {
    const id = i + 1;
    const [restMin, url, grams] = ROASTERS[roaster];
    const amount = x.g ?? grams;
    const rest = x.rest ?? restMin + (restMin >= 14 ? jitter(-2, 7) : jitter(0, 4));
    let opened = x.open ?? null;
    let emptied = null;
    const frz = x.frz
      ? { started_on: x.frz[0], ended_on: x.frz[1], state_before: x.frz[2] ?? "sealed", mode: x.frz[3] ?? "bag" }
      : null;

    if (state === "empty") {
      const frozenDays = frz ? days(frz.started_on, frz.ended_on) : 0;
      opened = addDays(roast, rest + frozenDays + jitter(0, 9));
      if (frz && opened <= frz.ended_on) opened = addDays(frz.ended_on, jitter(1, 4));
      const lasts = Math.max(5, Math.round(amount / 20) + jitter(-2, 4));
      emptied = addDays(opened, x.doses ? lasts + 34 : lasts);
      if (x.doses)
        freezes.push({
          bag_id: id,
          started_on: addDays(opened, 6),
          ended_on: emptied,
          state_before: "open",
          mode: "doses",
        });
      if (emptied >= TODAY) throw new Error(`${name} empties in the future`);
    }
    if (frz) freezes.push({ bag_id: id, ...frz });
    if (opened && opened < roast) throw new Error(`${name} opened before roast`);

    const [caffeine, detail] = x.caf ?? ["regular", null];
    const created = addDays(roast, jitter(2, 5));
    const last = [created, opened, emptied, frz?.started_on, frz?.ended_on].filter(Boolean).sort().at(-1);
    bags.push({
      id,
      name,
      state,
      caffeine,
      decaf_method: caffeine === "decaf" ? detail : null,
      low_caf_reason: caffeine === "low_caf" ? detail : null,
      product_url: url,
      roaster_id: roasterIds.get(roaster),
      origin_id: origins.indexOf(origin) + 1,
      region,
      producer,
      farm,
      amount_g: amount,
      roast_date: roast,
      roast_level: level,
      agtron,
      rest_days: rest,
      opened_on: opened,
      emptied_on: emptied,
      created_at: stamp(created),
      updated_at: stamp(last),
      roaster,
      origin,
      process,
      notes,
    });
    for (const p of process) bagTags.push([id, tagId("processing", p)]);
    for (const v of varietals) bagTags.push([id, tagId("varietal", v)]);
    notes.forEach((n, i) => {
      bagTags.push([id, tagId("tasting_note", n), i]);
    });
  },
);

// Bag 15 opened 2026-12-02, bag 36 opened 2026-11-28 (doses frozen 2026-12-08), bag 67 opened 2026-12-01.
const bagNotes = [
  [
    15,
    "2026-12-02T14:18:00.000Z",
    "First brew at 23 days off roast\n\nCracked the bag this morning and the dry fragrance is all dried redcurrant and crisp black tea. Started with my usual Sey baseline on the V60:\n- 15g coffee to 255g water (1:17)\n- Water at 98°C, Lotus light & bright recipe\n- 45g bloom for 45 seconds, then two slow center pours to 150g and 255g\n- Total drawdown finished right at 3:10\n\nHot out of the carafe it tastes a little tight and tea-like, with a dry finish that makes me think it still has some gas to let go. Once it cooled below 55°C the redcurrant acidity opened up nicely and a gentle dark plum sweetness came in behind it. Going to give it two more days before touching the grind.",
  ],
  [
    15,
    "2026-12-05T13:40:00.000Z",
    "Day 26, pushed extraction a little harder\n\nWent two clicks finer on the ZP6 (4.3 down from 4.5) and kept the same 1:17 ratio at boiling off the kettle. Drawdown stretched to 3:35 with a light swirl after the final pour, and the cup completely woke up.\n\n**What changed:**\n1. The dry astringency from the first cup is gone.\n2. Plum sweetness carries all the way through the finish instead of showing up only when cold.\n3. Aroma while sipping reminds me of Earl Grey and red currant jam.\n\nEasily my favorite Sey Burundi from this year so far. Worth trying a flat-bottom brewer next to see if it rounds out the acidity without muting the florals.",
  ],
  [
    15,
    "2026-12-09T15:05:00.000Z",
    "Orea V3 comparison\n\nBrewed side by side with yesterday's V60 recipe using negotiated Kalita 185 filters, 15g to 250g, 97°C, four equal pours after a 50g bloom. Finished in 2:45. Much rounder body and heavier cooked plum, almost syrupy when lukewarm, though it loses a bit of that sparkling redcurrant lift on the front.\n\nI still prefer the V60 for morning cups when I want clarity, but the Orea makes a great afternoon cup when I want something softer. About 90g left in the bag, so I will probably finish it on V60 before it starts fading.",
  ],
  [
    15,
    "2026-12-11T14:12:00.000Z",
    "Tried a 1:18 ratio at 4.1 clicks just to see where the ceiling is. Super clean, long black tea finish, zero bitterness even when pushed to 3:45. Keeping this recipe bookmarked for future washed Kayanza lots.",
  ],
  [
    36,
    "2026-11-28T16:10:00.000Z",
    "Opening day dial-in (26 days rested)\n\nHuge strawberry jam aroma as soon as the valve opened. Because naturals from Hambela can get muddy fast if you push them too hard, I started cooler and shorter than usual:\n- 16g in, 250g out (1:15.6)\n- 92°C water\n- 50g bloom for 40s, then steady laminar pour to 150g and 250g\n- Drawdown: 2:35\n\nReally juicy right away. Bright ripe strawberry up front, soft yellow peach in the middle, and a light milk chocolate finish that lingers without any boozy ferment. Slightly hollow at the very end, so I can probably bump the temperature to 93°C or tighten the grind by one click next time.",
  ],
  [
    36,
    "2026-12-03T14:25:00.000Z",
    "Switch hybrid experiment\n\nWanted to see how this holds up with a short steep at the end:\n1. Open valve, 50g bloom at 93°C for 45 seconds.\n2. Open valve pour to 150g by 1:15.\n3. Close valve, drop water to 88°C, pour to 250g and steep for 45 seconds.\n4. Release at 2:00, finished draining at 2:55.\n\nThat fixed the slightly hollow finish completely. The peach note turned into ripe white peach syrup and the chocolate undertone feels much more integrated. Still super clean for a natural Ethiopian, with none of the heavy winey funk you sometimes get from Guji.",
  ],
  [
    36,
    "2026-12-08T20:45:00.000Z",
    "Froze the rest of the bag in single doses\n\nWeighed out six 16g centrifuge tubes and stuck them in the deep freezer since I have too many bags open at once and this is right at its peak. Left one dose out for tomorrow morning so I can compare a fresh grind against the first frozen tube next week.",
  ],
  [67, "2026-11-20T18:42:00.000Z", "Gift from Dana. Says the roaster only had 40 bags of it."],
  [
    67,
    "2026-12-01T13:15:00.000Z",
    "15g in, 250g out, 94°C, 2:50.\nBig cinnamon smell, but a little sharp. Try coarser.",
  ],
  [
    67,
    "2026-12-08T13:05:00.000Z",
    "Two clicks coarser, 3:05. Much sweeter, and the grape shows up as it cools.\nBuy this again.",
  ],
];

// What the bags cost. Shoebox and H&S box prices are real (receipts, Dec 2026); the rest are typical retail prices.
// seller, name, bags per box, box price, shipping, state, boxes (bag ids)
const SUBSCRIPTIONS = [
  [
    "Shoebox",
    null,
    2,
    3200,
    0,
    "active",
    [
      [60, 89],
      [91, 92],
      [61, 90],
    ],
  ],
  [
    "H&S",
    null,
    2,
    3200,
    0,
    "active",
    [
      [16, 93],
      [18, 19],
      [20, 94],
    ],
  ],
  ["Sey", "Filter", 1, 2700, 0, "active", [[9], [10], [11], [12], [13], [14]]],
  ["Hydrangea", null, 1, 2500, 600, "paused", [[1], [2], [3]]],
  ["Onyx", "Explorer", 1, 2400, 600, "ended", [[37], [38]]],
];
// Bag price and shipping per one-off order. Overseas roasters ship for $15 to $25.
const RETAIL = {
  Hydrangea: [2600, 600],
  Sey: [2700, 0],
  "H&S": [2400, 800],
  "Flower Child": [2400, 500],
  Moonwake: [2500, 600],
  "Rogue Wave": [2400, 1200],
  Onyx: [2400, 600],
  "Tim Wendelboe": [2600, 2200],
  DAK: [2400, 2000],
  "La Cabra": [2400, 1800],
  "Coffee Collective": [2200, 2000],
  Subtext: [2500, 1200],
  April: [2400, 1800],
  Manhattan: [3000, 2000],
  Prodigal: [2600, 500],
  XLIII: [3600, 900],
  "Bean’s Beans": [2800, 800],
  "Black & White": [2000, 500],
  Passenger: [2100, 500],
  Heart: [2100, 500],
  "Counter Culture": [1950, 0],
  "Square Mile": [2200, 2000],
  Dayglow: [2200, 600],
  "Proud Mary": [2400, 900],
  Coava: [2100, 500],
  Hatch: [2400, 1200],
  Nomad: [2400, 2000],
  Glitch: [2800, 1800],
  Kurasu: [2000, 1500],
  Friedhats: [2200, 2000],
  "Sweet Bloom": [2000, 500],
  "George Howell": [2400, 600],
};
// Bought at the café: sales tax, no shipping, ordered the day it came home.
const IN_PERSON = { Olympia: [1900, 0.101], Intelligentsia: [2000, 0.1025], Verve: [3400, 0.0925] };
// Lots that cost more than the roaster's usual bag.
const ITEM = { 4: 5500, 17: 4000, 22: 3800, 35: 3600, 49: 3800, 62: 4200, 95: 3800 };
// Orders with more than one bag or something unusual.
const SPECIAL = [
  { bags: [36, 95], itemized: true },
  { bags: [31, 96], discountPct: 20, freeShipping: true, note: "Holiday sale, 20% off" },
  { bags: [52], discount: 250, note: "10% off first order" },
  { bags: [82], note: "Ships from Tokyo" },
];
const GIFTS = new Set([66]);

function pricingSql() {
  const byId = new Map(bags.map((b) => [b.id, b]));
  const sellers = [];
  const sellerId = (name) => (sellers.includes(name) ? sellers.indexOf(name) : sellers.push(name) - 1) + 1;
  const orders = [];
  const bagPrices = [];
  const used = new Set();
  const addOrder = (o, members) => {
    const id = orders.push(o);
    for (const [bagId, item] of members) {
      if (used.has(bagId)) throw new Error(`Bag ${bagId} is in two orders`);
      used.add(bagId);
      const bag = byId.get(bagId);
      if (o.ordered_on > bag.created_at.slice(0, 10)) throw new Error(`${bag.name} arrived before it was ordered`);
      bagPrices.push([bagId, id, item]);
    }
  };

  const subscriptions = SUBSCRIPTIONS.map(([seller, name, perBox, price, shipping, state, boxes], i) => {
    for (const box of boxes) {
      if (box.length !== perBox) throw new Error(`${seller} box has ${box.length} bags`);
      const roast = byId.get(box[0]).roast_date;
      if (box.some((b) => byId.get(b).roaster !== seller || byId.get(b).roast_date !== roast))
        throw new Error(`${seller} box mixes bags`);
      addOrder(
        {
          seller_id: sellerId(seller),
          subscription_id: i + 1,
          ordered_on: addDays(roast, -4),
          items_cents: null,
          shipping_cents: shipping,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: price + shipping,
          note: null,
        },
        box.map((b) => [b, null]),
      );
    }
    return {
      id: i + 1,
      seller_id: sellerId(seller),
      name,
      bags_per_box: perBox,
      price_cents: price,
      shipping_cents: shipping,
      active: state === "active" ? 1 : 0,
      ended: state === "ended" ? 1 : 0,
    };
  });

  const oneOff = (ids, { itemized = false, discountPct = 0, discount = 0, freeShipping = false, note = null } = {}) => {
    const first = byId.get(ids[0]);
    const inPerson = IN_PERSON[first.roaster];
    const [base, shipping] = inPerson ? [inPerson[0], 0] : RETAIL[first.roaster];
    const items = ids.map((id) => ITEM[id] ?? base);
    const subtotal = items.reduce((a, b) => a + b, 0);
    const off = discount + Math.round((subtotal * discountPct) / 100);
    const tax = inPerson ? Math.round(subtotal * inPerson[1]) : 0;
    const ship = freeShipping ? 0 : shipping;
    const ordered = inPerson ? first.created_at.slice(0, 10) : addDays(first.roast_date, -3);
    addOrder(
      {
        seller_id: sellerId(first.roaster),
        subscription_id: null,
        ordered_on: ordered,
        items_cents: subtotal,
        shipping_cents: ship,
        tax_cents: tax,
        discount_cents: off,
        total_cents: subtotal + ship + tax - off,
        note,
      },
      ids.map((id, i) => [id, itemized || ids.length === 1 ? items[i] : null]),
    );
  };
  for (const special of SPECIAL) oneOff(special.bags, special);
  for (const bag of bags) if (!used.has(bag.id) && !GIFTS.has(bag.id)) oneOff([bag.id]);

  const dated = orders
    .map((o, i) => ({ ...o, id: i + 1 }))
    .sort((a, b) => a.ordered_on.localeCompare(b.ordered_on) || a.id - b.id);
  const renumber = new Map(dated.map((o, i) => [o.id, i + 1]));
  const ordered = [...sellers.entries()].sort(([, a], [, b]) => a.localeCompare(b));
  const sellerIds = new Map(ordered.map(([i], n) => [i + 1, n + 1]));
  return [
    "-- Price tracking for the demo (schema: migrations/0014_pricing.sql and 0017_subscription_name.sql), generated by scripts/demo/seed.mjs.",
    "DELETE FROM orders;",
    "DELETE FROM subscriptions;",
    "DELETE FROM sellers;",
    "INSERT INTO settings (key, value) VALUES ('price_tracking', '1');",
    ...ordered.map(([i, name]) => `INSERT INTO sellers (id, name) VALUES (${sellerIds.get(i + 1)}, ${q(name)});`),
    ...subscriptions.map(
      (s) =>
        `INSERT INTO subscriptions (id, seller_id, name, bags_per_box, price_cents, shipping_cents, tax_cents, active, ended) VALUES (${s.id}, ${sellerIds.get(s.seller_id)}, ${q(s.name)}, ${s.bags_per_box}, ${s.price_cents}, ${s.shipping_cents}, 0, ${s.active}, ${s.ended});`,
    ),
    ...dated.map(
      (o) =>
        `INSERT INTO orders (id, seller_id, subscription_id, ordered_on, items_cents, shipping_cents, tax_cents, discount_cents, total_cents, note) VALUES (${renumber.get(o.id)}, ${sellerIds.get(o.seller_id)}, ${q(o.subscription_id)}, ${q(o.ordered_on)}, ${q(o.items_cents)}, ${o.shipping_cents}, ${o.tax_cents}, ${o.discount_cents}, ${o.total_cents}, ${q(o.note)});`,
    ),
    ...bagPrices
      .sort(([a], [b]) => a - b)
      .map(
        ([bag, order, item]) =>
          `UPDATE bags SET order_id = ${renumber.get(order)}, item_cents = ${q(item)} WHERE id = ${bag};`,
      ),
  ];
}

const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function bagSvg(bag, variant) {
  const [bg, pouch, ink, accent] = ROASTERS[bag.roaster][3];
  const level = bag.roast_level.replace("_", "-");
  const titleSize = bag.name.length > 22 ? 30 : bag.name.length > 15 ? 36 : 44;
  const words = bag.name.split(" ");
  const lines = [];
  for (const w of words) {
    const lastLine = lines.at(-1);
    if (lastLine && (lastLine + " " + w).length <= (titleSize > 36 ? 13 : 18))
      lines[lines.length - 1] = lastLine + " " + w;
    else lines.push(w);
  }
  const title = lines
    .slice(0, 3)
    .map(
      (l, i) =>
        `<text x="400" y="${452 + i * (titleSize + 8)}" font-size="${titleSize}" font-weight="700" text-anchor="middle" fill="${ink}">${esc(l)}</text>`,
    )
    .join("");
  const noteY = 452 + Math.min(lines.length, 3) * (titleSize + 8) + 22;
  const shape =
    variant === 0
      ? `<path d="M232 150 h336 l24 560 q0 26 -26 26 h-332 q-26 0 -26 -26 z" fill="${pouch}"/><rect x="232" y="150" width="336" height="34" fill="${ink}" opacity=".08"/>`
      : variant === 1
        ? `<rect x="222" y="140" width="356" height="600" rx="18" fill="${pouch}"/><rect x="222" y="140" width="356" height="40" rx="18" fill="${accent}" opacity=".9"/>`
        : `<path d="M240 150 h320 q14 0 16 14 l20 556 q1 20 -19 20 h-354 q-20 0 -19 -20 l20 -556 q2 -14 16 -14 z" fill="${pouch}"/><rect x="226" y="196" width="348" height="10" rx="5" fill="${accent}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">
  <rect width="800" height="800" fill="${bg}"/>
  <ellipse cx="400" cy="748" rx="210" ry="16" fill="#000" opacity=".10"/>
  ${shape}
  <rect x="232" y="150" width="336" height="590" fill="url(#shade)" opacity=".5"/>
  <circle cx="400" cy="246" r="13" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-width="3"/>
  <g font-family="Helvetica Neue, Helvetica, Arial, sans-serif">
    <text x="400" y="320" font-size="22" font-weight="700" letter-spacing="6" text-anchor="middle" fill="${accent === pouch ? ink : accent}">${esc(bag.roaster.toUpperCase())}</text>
    <line x1="340" y1="350" x2="460" y2="350" stroke="${ink}" stroke-opacity=".35" stroke-width="2"/>
    <text x="400" y="398" font-size="20" letter-spacing="3" text-anchor="middle" fill="${ink}" opacity=".75">${esc(bag.origin.toUpperCase())}</text>
    ${title}
    <text x="400" y="${noteY}" font-size="19" text-anchor="middle" fill="${ink}" opacity=".8">${esc(bag.notes.join(" / "))}</text>
    <text x="400" y="${noteY + 30}" font-size="17" text-anchor="middle" fill="${ink}" opacity=".6">${esc(bag.process.join(" ") + " / " + level)}</text>
    <text x="400" y="700" font-size="18" font-weight="700" text-anchor="middle" fill="${ink}" opacity=".7">${bag.amount_g} g${bag.caffeine === "decaf" ? "  /  DECAF" : bag.caffeine === "low_caf" ? "  /  LOW CAF" : ""}</text>
  </g>
  <defs><linearGradient id="shade" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".10"/><stop offset=".18" stop-color="#fff" stop-opacity=".18"/><stop offset=".85" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".14"/></linearGradient></defs>
</svg>`;
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "images"), { recursive: true });

const variants = new Map();
const images = [];
const published = readdirSync(PUBLISHED);
for (const bag of bags) {
  if (!variants.has(bag.roaster)) variants.set(bag.roaster, variants.size % 3);
  const kept = published.find((f) => f.startsWith(`${bag.id}-`));
  if (kept) {
    bag.image_key = `images/bags/${kept}`;
    copyFileSync(join(PUBLISHED, kept), join(OUT, "images", kept));
    images.push(`${bag.image_key}\t${join(OUT, "images", kept)}`);
    continue;
  }
  const bytes = await sharp(Buffer.from(bagSvg(bag, variants.get(bag.roaster))))
    .webp({ quality: 86 })
    .toBuffer();
  const key = `images/bags/${bag.id}-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.webp`;
  bag.image_key = key;
  const file = join(OUT, "images", key.split("/").pop());
  writeFileSync(file, bytes);
  images.push(`${key}\t${file}`);
}

const cols = [
  "id",
  "name",
  "state",
  "caffeine",
  "decaf_method",
  "low_caf_reason",
  "product_url",
  "image_key",
  "roaster_id",
  "origin_id",
  "region",
  "producer",
  "farm",
  "amount_g",
  "roast_date",
  "roast_level",
  "agtron",
  "rest_days",
  "opened_on",
  "emptied_on",
  "created_at",
  "updated_at",
];
const sql = [
  "DELETE FROM bag_tags;",
  "DELETE FROM freezes;",
  "DELETE FROM bag_notes;",
  "DELETE FROM bags;",
  "DELETE FROM tags;",
  "DELETE FROM origins;",
  "DELETE FROM roasters;",
  "DELETE FROM settings;",
  ...[...roasterIds].map(
    ([n, id]) => `INSERT INTO roasters (id, name, rest_min_days) VALUES (${id}, ${q(n)}, ${ROASTERS[n][0]});`,
  ),
  ...origins.map((o, i) => `INSERT INTO origins (id, name) VALUES (${i + 1}, ${q(o)});`),
  ...tags.map(
    (t, i) =>
      `INSERT INTO tags (id, kind, name, family) VALUES (${i + 1}, ${q(t.kind)}, ${q(t.name)}, ${q(t.family)});`,
  ),
  ...bags.map((b) => `INSERT INTO bags (${cols.join(", ")}) VALUES (${cols.map((c) => q(b[c])).join(", ")});`),
  ...bagTags.map(
    ([b, t, position = null]) => `INSERT INTO bag_tags (bag_id, tag_id, position) VALUES (${b}, ${t}, ${q(position)});`,
  ),
  ...freezes.map(
    (f) =>
      `INSERT INTO freezes (bag_id, started_on, ended_on, state_before, mode) VALUES (${f.bag_id}, ${q(f.started_on)}, ${q(f.ended_on)}, ${q(f.state_before)}, ${q(f.mode)});`,
  ),
  ...bagNotes.map(
    ([bag, at, body]) => `INSERT INTO bag_notes (bag_id, body, created_at) VALUES (${bag}, ${q(body)}, ${q(at)});`,
  ),
];
writeFileSync(join(OUT, "seed.sql"), sql.join("\n") + "\n");
writeFileSync(join(OUT, "pricing.sql"), pricingSql().join("\n") + "\n");
writeFileSync(join(OUT, "images.tsv"), images.join("\n") + "\n");

const count = (s) => bags.filter((b) => b.state === s).length;
console.log(
  `${bags.length} bags (sealed ${count("sealed")}, open ${count("open")}, frozen ${count("frozen")}, empty ${count("empty")}), ${roasterIds.size} roasters, ${origins.length} origins, ${tags.length} tags, ${freezes.length} freezes`,
);
