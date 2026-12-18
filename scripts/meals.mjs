// Lowkey Luxe weekly budget meals. Runs every Wednesday on GitHub Actions, for free.
// Builds 6 cheap family dinners from this week's grocery deals; costs are added up in code.
import { load, save, today, ai, hasAI } from "./lib.mjs";

const data = load();
data.deals ||= [];
const t = today();
const grocery = data.deals.filter(d => d.category === "grocery" && d.status !== "dead" && (!d.expires || d.expires >= t) && typeof d.price === "number")
  .slice(0, 60)
  .map(d => ({ id: d.id, store: d.store, item: d.title, price: d.price, priceText: d.priceText || "" }));
console.log(`${grocery.length} grocery deals to cook with`);

const SYSTEM = `You write ORIGINAL budget family dinners for "Lowkey Luxe", a free deals app in Knoxville, TN.
Return JSON {"meals":[...]} with exactly 6 meals (5 dinners + 1 breakfast-for-dinner is fine), each for 4 people, under 50 minutes, weeknight-simple.
Use this week's sale items where you can (cite their id in dealId). Vary them: no two with the same main protein; at least one meatless and one one-pan or slow-cooker meal.
Each meal: emoji (one food emoji), title (max 45 chars), time (e.g. "35 min"), tags (1-2 short strings like "One pan"), steps (3-6 short steps in your own words),
ingredients: [{item (with the amount used, e.g. "1 lb ground turkey"), cost (number: cost of the AMOUNT USED, not the whole package), dealId (only for sale items, else omit)}].
For non-sale staples use typical Knoxville Kroger/Aldi prices. Be realistic and cheap: aim for $1-$3 per plate. Never copy recipes from websites.`;

// Built-in dinners (our own recipes) used when no AI key is set. [item, typical cost of amount used, sale-match regex, share of a package used]
const BOOK = [
  { emoji: "🌮", title: "Sheet-pan chicken fajitas", time: "35 min", tags: ["One pan"], protein: "chicken",
    ing: [["1.5 lb chicken breast", 5.5, /chicken (breast|tender)/i, 0.5], ["3 bell peppers", 2.4, /pepper/i, 1], ["1 onion", 0.6, /onion/i, 0.3], ["8 tortillas", 1.6, /tortilla/i, 0.8], ["Fajita seasoning + oil", 0.6]],
    steps: ["Heat oven to 425°F.", "Slice chicken, peppers and onion; toss with oil and seasoning on a sheet pan.", "Roast 20-25 minutes, stirring once.", "Warm tortillas and fill."] },
  { emoji: "🍝", title: "Ground beef & veggie pasta bake", time: "40 min", tags: ["Freezes well"], protein: "beef",
    ing: [["1 lb ground beef", 4.5, /ground beef|ground chuck/i, 1], ["1 lb pasta", 1.1, /pasta|penne|spaghetti|rotini/i, 1], ["24 oz jar pasta sauce", 2, /pasta sauce|marinara|ragu|prego/i, 1], ["1 cup shredded mozzarella", 1.3, /shredded cheese|mozzarella/i, 0.5], ["Frozen spinach", 0.8]],
    steps: ["Boil pasta 2 minutes less than the box says.", "Brown beef, drain, stir in sauce and spinach.", "Mix with pasta, top with cheese.", "Bake at 375°F for 15 minutes."] },
  { emoji: "🍛", title: "Black bean & rice burrito bowls", time: "25 min", tags: ["Meatless", "Under $1.50 a plate"], protein: "beans",
    ing: [["2 cans black beans", 1.6, /black beans|beans/i, 1], ["1.5 cups rice", 0.6, /\brice\b/i, 0.3], ["1 cup salsa", 1, /salsa/i, 0.5], ["1 cup frozen corn", 0.6, /corn/i, 0.5], ["Shredded cheese + sour cream", 1.4, /sour cream|shredded cheese/i, 0.4]],
    steps: ["Cook rice.", "Warm beans and corn with a little cumin and salt.", "Build bowls: rice, beans, corn, salsa, cheese, sour cream."] },
  { emoji: "🥔", title: "Loaded baked potato bar", time: "45 min", tags: ["Kid favorite"], protein: "bacon",
    ing: [["5 lb bag potatoes (half)", 1.8, /potato/i, 0.5], ["6 slices bacon", 2.2, /bacon/i, 0.5], ["1 cup shredded cheddar", 1.3, /shredded cheese|cheddar/i, 0.5], ["Sour cream", 0.9, /sour cream/i, 0.5], ["Frozen broccoli", 1, /broccoli/i, 1]],
    steps: ["Microwave or bake potatoes until soft (8-10 min microwave, 45 min oven).", "Cook bacon and crumble; steam broccoli.", "Split potatoes and let everyone load their own."] },
  { emoji: "🍳", title: "Breakfast-for-dinner egg scramble", time: "20 min", tags: ["Breakfast for dinner", "Under $1.50 a plate"], protein: "eggs",
    ing: [["12 eggs", 2.6, /\beggs?\b/i, 1], ["1/2 lb breakfast sausage", 2, /sausage/i, 0.5], ["8 slices toast", 0.9, /bread/i, 0.5], ["1/2 cup shredded cheese", 0.7, /shredded cheese/i, 0.25], ["Butter", 0.3]],
    steps: ["Brown sausage in a big skillet.", "Whisk eggs with salt and pepper, pour in and stir gently until just set.", "Top with cheese; serve with buttered toast."] },
  { emoji: "🍲", title: "Slow-cooker chicken tortilla soup", time: "15 min + slow cooker", tags: ["Slow cooker"], protein: "chicken",
    ing: [["1 lb chicken thighs", 3, /chicken thigh|chicken/i, 0.5], ["1 can diced tomatoes", 0.9, /diced tomatoes|tomatoes/i, 1], ["1 can black beans", 0.8, /beans/i, 1], ["1 cup frozen corn", 0.6, /corn/i, 0.5], ["4 cups chicken broth", 1.5, /broth/i, 1], ["Tortilla chips", 1, /tortilla chips|chips/i, 0.3]],
    steps: ["Put chicken, tomatoes, beans, corn, broth and taco seasoning in the slow cooker.", "Cook on low 6 hours (or high 3).", "Shred chicken, serve over crushed chips."] },
  { emoji: "🍜", title: "Turkey veggie fried rice", time: "25 min", tags: ["One pan"], protein: "turkey",
    ing: [["1 lb ground turkey", 3.8, /ground turkey|turkey/i, 1], ["2 cups rice", 0.8, /\brice\b/i, 0.4], ["12 oz frozen mixed veggies", 1.2, /frozen (mixed )?veg|vegetables/i, 1], ["3 eggs", 0.7, /\beggs?\b/i, 0.25], ["Soy sauce + garlic", 0.5]],
    steps: ["Cook rice (day-old works best).", "Brown turkey with garlic; push aside and scramble eggs.", "Add veggies and rice, splash with soy sauce, fry 5 minutes."] },
  { emoji: "🌭", title: "Smoked sausage, potatoes & green beans", time: "35 min", tags: ["One pan"], protein: "sausage",
    ing: [["14 oz smoked sausage", 3, /smoked sausage|sausage|kielbasa/i, 1], ["2 lb potatoes", 1.5, /potato/i, 0.4], ["2 cans green beans", 1.4, /green beans/i, 1], ["Butter + seasoning", 0.5]],
    steps: ["Cube potatoes and cook in a covered skillet with a little oil 15 minutes.", "Add sliced sausage and brown.", "Stir in drained green beans and season."] },
  { emoji: "🍕", title: "French bread pizzas", time: "20 min", tags: ["Kid favorite"], protein: "pepperoni",
    ing: [["1 loaf French bread", 1.5, /french bread|bread/i, 1], ["1 cup pizza sauce", 1, /pizza sauce|pasta sauce/i, 0.6], ["2 cups shredded mozzarella", 2.6, /mozzarella|shredded cheese/i, 1], ["Pepperoni", 1.5, /pepperoni/i, 0.6], ["Bagged salad", 2, /salad/i, 1]],
    steps: ["Heat oven to 425°F.", "Split bread lengthwise, top with sauce, cheese and pepperoni.", "Bake 10-12 minutes; serve with salad."] },
  { emoji: "🥣", title: "Creamy tomato soup & grilled cheese", time: "25 min", tags: ["Meatless"], protein: "cheese",
    ing: [["2 cans tomato soup", 2, /tomato soup|soup/i, 1], ["8 slices bread", 0.9, /bread/i, 0.5], ["8 slices cheese", 1.8, /sliced cheese|american cheese|cheese/i, 0.7], ["Butter", 0.4]],
    steps: ["Heat soup with a splash of milk.", "Butter bread, add cheese, griddle until golden on both sides.", "Cut into strips for dunking."] },
  { emoji: "🐟", title: "Crispy fish tacos with slaw", time: "30 min", tags: ["Fast"], protein: "fish",
    ing: [["Frozen breaded fish fillets", 4.5, /fish|tilapia|cod/i, 1], ["8 tortillas", 1.6, /tortilla/i, 0.8], ["1/2 bag coleslaw mix", 0.9, /coleslaw|slaw|cabbage/i, 0.5], ["Mayo + lime", 0.6]],
    steps: ["Bake fish per the box.", "Toss slaw with mayo, lime juice and salt.", "Fill tortillas with fish and slaw."] },
  { emoji: "🥘", title: "Pork chops with apples & rice", time: "35 min", tags: ["One pan"], protein: "pork",
    ing: [["4 pork chops", 5, /pork chop|pork/i, 1], ["2 apples", 1, /apple/i, 0.3], ["1.5 cups rice", 0.6, /\brice\b/i, 0.3], ["Frozen green beans", 1, /green beans/i, 1], ["Butter + brown sugar", 0.4]],
    steps: ["Season and sear chops 4-5 minutes per side; set aside.", "Cook sliced apples in the pan with butter and a little brown sugar.", "Serve chops with apples, rice and green beans."] },
];

let out;
if (hasAI()) {
  try {
    out = await ai(SYSTEM, `Today is ${t}. This week's grocery sale items (JSON):\n${JSON.stringify(grocery)}`, { maxTokens: 4000 });
  } catch (e) { console.log("AI unavailable, using the built-in recipe book:", e.message); }
}
if (!out) {
  const live = data.deals.filter(d => d.category === "grocery" && d.status !== "dead" && (!d.expires || d.expires >= t) && typeof d.price === "number");
  const week = Math.floor(Date.now() / 6048e5);
  const scored = BOOK.map((r, n) => {
    const ingredients = r.ing.map(([item, est, re, share]) => {
      const hit = re && live.find(d => re.test(d.title));
      if (hit && hit.price > 0) return { item, cost: Math.min(est, +(hit.price * (share || 1)).toFixed(2)), dealId: hit.id };
      return { item, cost: est, est: true };
    });
    return { r, ingredients, sales: ingredients.filter(x => x.dealId).length, rot: (n + week) % BOOK.length };
  }).sort((a, b) => b.sales - a.sales || a.rot - b.rot);
  const pick = [], used = new Set();
  for (const x of scored) { if (used.has(x.r.protein)) continue; used.add(x.r.protein); pick.push(x); if (pick.length === 6) break; }
  if (!pick.some(x => ["beans", "cheese"].includes(x.r.protein))) pick[pick.length - 1] = scored.find(x => x.r.protein === "beans");
  out = { meals: pick.map(x => ({ ...x.r, ingredients: x.ingredients })) };
}
const ids = new Set(data.deals.map(d => d.id));
const stamp = t.slice(5).replace("-", "");
const now = new Date().toISOString();
const meals = (out.meals || []).slice(0, 6).map((m, n) => {
  const ingredients = (m.ingredients || []).map(x => {
    const cost = Math.max(0, Math.round((+x.cost || 0) * 100) / 100);
    return ids.has(x.dealId) ? { item: String(x.item), cost, dealId: x.dealId } : { item: String(x.item), cost, est: true };
  }).filter(x => x.item);
  const totalCost = Math.round(ingredients.reduce((s, x) => s + x.cost, 0) * 100) / 100;
  const price = Math.round(totalCost / 4 * 100) / 100;
  const saleEnds = ingredients.map(x => x.dealId && data.deals.find(d => d.id === x.dealId)?.expires).filter(Boolean).sort()[0];
  return {
    id: `meal-${(m.title || "dinner").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30)}-${stamp}`,
    category: "meals", store: "Lowkey Luxe Kitchen", emoji: m.emoji || "🍽️", title: String(m.title || "Budget dinner").slice(0, 60),
    time: m.time || "", servings: 4, ingredients, steps: (m.steps || []).map(String).slice(0, 6), tags: (m.tags || []).map(String).slice(0, 2),
    totalCost, price, priceText: `$${price.toFixed(2)}/serving`, expires: saleEnds || today(7),
    status: "verified", verifiedAt: now, addedAt: now, got: false,
    note: "Sale prices are from this week's ads; items marked est. use typical Knoxville Kroger/Aldi prices. Costs count only the amount you use. Prices vary by store.",
  };
}).filter(m => m.ingredients.length >= 3 && m.steps.length >= 2 && m.totalCost > 0);

if (meals.length < 4) { console.log("Too few good meals, keeping last week's"); process.exit(0); }
data.deals = [...meals, ...data.deals.filter(d => d.category !== "meals")];
save(data);
for (const m of meals) console.log(`  ${m.emoji} ${m.title}: $${m.price.toFixed(2)} a plate`);
