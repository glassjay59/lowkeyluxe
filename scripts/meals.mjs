// Lowkey Luxe weekly budget meals. Runs every Wednesday on GitHub Actions, for free.
// Builds 6 cheap family dinners from this week's grocery deals; costs are added up in code.
import { load, save, today, ai } from "./lib.mjs";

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

let out;
try {
  out = await ai(SYSTEM, `Today is ${t}. This week's grocery sale items (JSON):\n${JSON.stringify(grocery)}`, { maxTokens: 4000 });
} catch (e) {
  console.log("AI unavailable, keeping last week's meals:", e.message);
  process.exit(0);
}
const ids = new Set(grocery.map(g => g.id));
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
