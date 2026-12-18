// Lowkey Luxe deal robot. Runs on GitHub Actions every 6 hours, for free.
// 1. Reads the newest posts from deal-site RSS feeds.
// 2. Free GitHub Models AI turns each real deal into a clean card (or rules do, if AI is down).
// 3. Retires expired deals and saves deals.json, which the app reads.
import { load, save, today, ai, hasAI, cleanUrl, isBareHome, domainOf, slug, strip, decode, UA, sleep } from "./lib.mjs";

const FEEDS = [
  ["The Freebie Guy", "https://thefreebieguy.com/feed/"],
  ["Hip2Save", "https://hip2save.com/feed/"],
  ["Southern Savers", "https://www.southernsavers.com/feed/"],
  ["Kroger Krazy", "https://www.krogerkrazy.com/feed/"],
  ["iHeartKroger", "https://www.iheartkroger.com/feed/"],
  ["Money Saving Mom", "https://moneysavingmom.com/feed/"],
  ["Passionate Penny Pincher", "https://www.passionatepennypincher.com/feed/"],
  ["Free Stuff Finder", "https://www.freestufffinder.com/feed/"],
  ["The Krazy Coupon Lady", "https://thekrazycouponlady.com/feed"],
  ["Slickdeals", "https://slickdeals.net/newsearch.php?mode=frontpage&searcharea=deals&searchin=first&rss=1"],
  ["Ben's Bargains", "https://bensbargains.com/rss/"],
  ["DealNews", "https://www.dealnews.com/?rss=1&sort=time"],
  ["EatDrinkDeals", "https://www.eatdrinkdeals.com/feed/"],
  ["Knoxville news (deals & events)", "https://news.google.com/rss/search?q=Knoxville+(deal+OR+free+OR+discount+OR+%22half+off%22)+when:2d&hl=en-US&gl=US&ceid=US:en"],
];
const MAX_AGE_H = 48, MAX_NEW = 60, BATCH = 14, MAX_BATCHES = 6;
const CATS = ["grocery", "bathbody", "beauty", "electronics", "fashion", "food", "fun", "free", "everyday"];
const SOCIAL = /(facebook|twitter|x\.com|pinterest|instagram|tiktok|youtube|feedburner|wp\.com|gravatar|doubleclick|addtoany|feedblitz|google\.com\/maps|mailto:)/i;

const now = new Date();
const data = load();
data.deals ||= [];

// ---------- optional one-time copy from the old database ----------
if (process.env.SEED === "true") {
  try {
    const SB = "https://mrgrupnicyicmxjwwmkc.supabase.co/rest/v1/", H = { apikey: "sb_publishable_NjU9_afFMsTwqnzXipWVLQ_fauW5pvf" };
    const out = [];
    for (let off = 0; off < 5000; off += 1000) {
      const r = await fetch(`${SB}ll_deals?select=data&order=added_at.desc.nullslast&limit=1000&offset=${off}`, { headers: H });
      if (!r.ok) throw new Error("seed " + r.status);
      const rows = await r.json(); out.push(...rows.map(x => x.data)); if (rows.length < 1000) break;
    }
    if (out.length > 50) {
      const byId = new Map(data.deals.map(d => [d.id, d]));
      for (const d of out) if (d && d.id) byId.set(d.id, d);
      data.deals = [...byId.values()];
      console.log(`Seeded ${out.length} deals from the old database`);
    }
  } catch (e) { console.log("Seed skipped:", e.message); }
}

// ---------- read feeds ----------
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decode(m[1]).trim() : "";
}
function parse(xml, sourceName) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let link = tag(b, "link");
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); link = m ? decode(m[1]) : ""; }
    const date = new Date(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date") || 0);
    const html = tag(b, "content:encoded") || tag(b, "content") || tag(b, "description") || tag(b, "summary");
    const imgs = [];
    for (const m of b.matchAll(/<(?:media:content|media:thumbnail|enclosure)[^>]*url="([^"]+)"/gi)) imgs.push(decode(m[1]));
    for (const m of decode(html).matchAll(/<img[^>]*src="([^"]+)"/gi)) imgs.push(m[1]);
    const image = imgs.find(u => /^https:\/\//.test(u) && !/(pixel|1x1|gravatar|feedburner|emoji|spacer|logo|avatar|\.gif)/i.test(u)) || "";
    const home = domainOf(link);
    const links = [];
    for (const m of decode(html).matchAll(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const u = m[1];
      if (!/^https?:\/\//.test(u) || SOCIAL.test(u) || domainOf(u) === home || /tryprimefree|amazonprime|gp\/prime|\/signup|apps\.apple|play\.google/i.test(u)) continue;
      const c = cleanUrl(u); if (c && !links.some(x => x.url === c)) links.push({ url: c, text: strip(m[2]).slice(0, 50) });
      if (links.length >= 6) break;
    }
    items.push({ sourceName, link: cleanUrl(link) || link, title: strip(tag(b, "title")), date, text: strip(html).slice(0, 700), image, links });
  }
  return items;
}
async function getFeed([name, url]) {
  try {
    const ctl = AbortSignal.timeout(20000);
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml, text/xml, */*" }, signal: ctl });
    if (!r.ok) { console.log(`  ${name}: HTTP ${r.status}`); return []; }
    const items = parse(await r.text(), name);
    console.log(`  ${name}: ${items.length} posts`);
    return items;
  } catch (e) { console.log(`  ${name}: ${e.message}`); return []; }
}

console.log("Reading feeds…");
const all = (await Promise.all(FEEDS.map(getFeed))).flat();

const seen = new Set(data.seen || []);
const haveSrc = new Set(data.deals.map(d => d.source).filter(Boolean));
const fresh = all
  .filter(i => i.link && i.title && !isNaN(i.date) && now - i.date < MAX_AGE_H * 36e5)
  .filter(i => !seen.has(i.link) && !haveSrc.has(i.link))
  .filter(i => !/(giveaway|sweepstakes|win a |recipe|podcast|weekly roundup|coupon match ?ups?$|sponsored)/i.test(i.title))
  .sort((a, b) => b.date - a.date);
// keep a fair mix: at most 8 posts per site per run
const perSite = {}, queue = [];
for (const i of fresh) { perSite[i.sourceName] = (perSite[i.sourceName] || 0) + 1; if (perSite[i.sourceName] <= 8) queue.push(i); }
const todo = queue.slice(0, BATCH * MAX_BATCHES);
console.log(`${all.length} posts read, ${fresh.length} new, ${todo.length} to check`);

// ---------- turn posts into deal cards ----------
const SYSTEM = `You turn shopping-deal blog posts into short deal cards for "Lowkey Luxe", a free deals app for men and women in Knoxville, TN (USA).
Return JSON: {"deals":[{...}]} with one object per post you KEEP (skip the rest). Fields:
i (the post number), store (store name), storeDomain (e.g. "target.com"), category (one of: ${CATS.join(", ")}),
title (max 70 chars, YOUR OWN words, specific: product + the deal), price (number: final price per item after stacking, 0 if free, null if unknown),
was (number regular price or null), priceText (short like "$4.99", "FREE", "40% off", "BOGO"), expires ("YYYY-MM-DD" only if the post states an end date, else ""),
steps (2-4 short how-to strings, your own words), combo (true if it stacks coupons/offers), local (true ONLY for Knoxville / East Tennessee / Pigeon Forge / Gatlinburg / Sevierville specific deals), area (town for local deals or ""),
url (the best direct product/deal link chosen ONLY from that post's links list; "" if none fits; never a store homepage).
Categories: grocery = Kroger, Aldi, Food City, Walmart groceries; bathbody = Bath & Body Works; beauty = makeup, skincare, hair; electronics = tech and gaming; fashion = men's and women's clothes and shoes; food = restaurant and fast-food deals; fun = movies, events, attractions, experiences; free = freebies and samples; everyday = Target, Walmart, Amazon home, tools and everything else.
KEEP only real, current US deals with a concrete price or % off or a freebie. SKIP: giveaways, sweepstakes, credit cards, bank bonuses, news, recipes, opinion, vague roundups with no single standout deal, expired deals, adult products, alcohol, gambling.
Never invent prices, codes, dates or links. Today is ${today()}.`;

function postBlock(i, n) {
  return `#${n} [${i.sourceName}, ${i.date.toISOString().slice(0, 10)}] ${i.title}\n${i.text}\nlinks: ${i.links.map(l => `${l.url} (${l.text})`).join(" | ") || "none"}`;
}
const KW = [
  ["bathbody", /bath ?& ?body|bbw\b|wallflower|3-wick/i], ["grocery", /kroger|aldi|food city|grocery|mega sale|digital coupon|ibotta|publix|harris teeter/i],
  ["food", /mcdonald|chick-fil-a|taco bell|wendy|sonic|popeyes|burger|pizza|starbucks|dunkin|restaurant|krispy|chipotle|subway|arby/i],
  ["fun", /movie|ticket|regal|amc|zoo|museum|dollywood|concert|groupon/i], ["beauty", /ulta|sephora|makeup|skincare|lipstick|mascara|cerave|olaplex|perfume|fragrance/i],
  ["electronics", /airpods|laptop|tv\b|monitor|headphone|ps5|xbox|nintendo|switch|ssd|ipad|iphone|samsung|charger|gaming/i],
  ["fashion", /men's|women's|boots|parka|nike|adidas|shoes|sneaker|jeans|hoodie|jacket|old navy|gap\b|kohl|levi|under armour|crocs/i], ["free", /\bfree\b/i],
];
const STORES = [["Amazon","amazon.com"],["Target","target.com"],["Walmart","walmart.com"],["Kroger","kroger.com"],["Aldi","aldi.us"],["Food City","foodcity.com"],["Costco","costco.com"],["Sam's Club","samsclub.com"],["Best Buy","bestbuy.com"],["Ulta","ulta.com"],["Sephora","sephora.com"],["Bath & Body Works","bathandbodyworks.com"],["Kohl's","kohls.com"],["Old Navy","oldnavy.gap.com"],["Nike","nike.com"],["Adidas","adidas.com"],["Home Depot","homedepot.com"],["Lowe's","lowes.com"],["Walgreens","walgreens.com"],["CVS","cvs.com"],["Dollar General","dollargeneral.com"],["Macy's","macys.com"],["JCPenney","jcpenney.com"],["Dick's","dickssportinggoods.com"],["Foot Locker","footlocker.com"],["Woot","woot.com"],["eBay","ebay.com"],["Newegg","newegg.com"],["Lowe's","lowes.com"],["McDonald's","mcdonalds.com"],["Chick-fil-A","chick-fil-a.com"],["Taco Bell","tacobell.com"],["Wendy's","wendys.com"],["Starbucks","starbucks.com"],["Dunkin'","dunkindonuts.com"],["Krispy Kreme","krispykreme.com"],["Regal","regmovies.com"],["AMC","amctheatres.com"]];
function byRules(i) {
  const t = i.title.replace(/^(GO!+|HOT!*|RUN!*|WOW!*|FREE!)\s*/i, "").replace(/\s*[|(].*$/, "").trim();
  const m = t.match(/(?:just|only|for|now|at|under)\s+\$(\d+(?:\.\d\d)?)/i) || t.match(/\$(\d+(?:\.\d\d)?)/);
  const free = !m && /\bfree\b/i.test(t) && !/free (shipping|s&h|ship)/i.test(t);
  if (!m && !free) return null;
  if (/(credit card|bonus|giveaway|sweepstakes|\bwin\b|survey|cash back app)/i.test(t)) return null;
  const hay = t + " " + i.text;
  const cat = free ? "free" : (KW.find(([c, r]) => c !== "free" && r.test(hay)) || ["everyday"])[0];
  const st = STORES.find(([n]) => new RegExp("\\b" + n.replace(/[.*+?^${}()|[\]\\']/g, ".?") + "", "i").test(t)) || STORES.find(([, d]) => i.links.some(l => domainOf(l.url).endsWith(d)));
  const link = (st && i.links.find(l => domainOf(l.url).endsWith(st[1]) && !isBareHome(l.url))) || i.links.find(l => !isBareHome(l.url));
  const knox = /knoxville|east tennessee|pigeon forge|gatlinburg|sevierville|farragut|maryville|oak ridge/i.test(hay);
  return { store: st ? st[0] : (link ? domainOf(link.url).split(".")[0].replace(/^./, c => c.toUpperCase()) : i.sourceName), storeDomain: st ? st[1] : (link ? domainOf(link.url) : ""),
    category: knox && cat === "everyday" ? "fun" : cat, title: t.slice(0, 80), price: free ? 0 : +m[1], priceText: free ? "FREE" : `$${m[1]}`, expires: "",
    steps: [st ? `Shop it at ${st[0]}` : "Tap Get deal to see it", "Price can change fast, so grab it soon", `Found by ${i.sourceName}`], combo: /coupon|stack|digital/i.test(hay), local: knox, url: link ? link.url : "" };
}

const added = [];
let aiOk = 0, aiFail = 0;
for (let b = 0; b < todo.length; b += BATCH) {
  const batch = todo.slice(b, b + BATCH);
  let cards = null;
  if (hasAI()) try {
    const out = await ai(SYSTEM, batch.map((i, n) => postBlock(i, n)).join("\n\n"));
    cards = (out.deals || []).filter(c => Number.isInteger(c.i) && batch[c.i]);
    aiOk++;
  } catch (e) { console.log("AI unavailable, using rules:", e.message); aiFail++; }
  else aiFail++;
  if (!cards) cards = batch.map((i, n) => { const c = byRules(i); return c && { ...c, i: n }; }).filter(Boolean);
  for (const c of cards) {
    const post = batch[c.i];
    if (!CATS.includes(c.category) || !c.title) continue;
    let url = c.url && post.links.some(l => l.url === cleanUrl(c.url)) ? cleanUrl(c.url) : "";
    if (!url || isBareHome(url)) url = post.link;
    const price = typeof c.price === "number" && c.price >= 0 ? Math.round(c.price * 100) / 100 : undefined;
    const was = typeof c.was === "number" && price !== undefined && c.was > price ? Math.round(c.was * 100) / 100 : undefined;
    const d = {
      id: `${slug(c.store || post.sourceName, 14)}-${slug(c.title, 30)}-${today().slice(5).replace("-", "")}`,
      store: String(c.store || "").slice(0, 40) || post.sourceName, storeDomain: c.storeDomain || domainOf(url),
      category: c.category, title: String(c.title).slice(0, 90),
      ...(price !== undefined && { price }), ...(was !== undefined && { was }),
      ...(was && price !== undefined && { pctOff: Math.round((1 - price / was) * 100) }),
      priceText: String(c.priceText || "").slice(0, 30) || undefined,
      expires: /^\d{4}-\d\d-\d\d$/.test(c.expires || "") && c.expires >= today() ? c.expires : "",
      url, image: post.image || undefined,
      steps: (Array.isArray(c.steps) ? c.steps : []).map(String).slice(0, 4),
      combo: !!c.combo, local: !!c.local, ...(c.local && c.area && { area: String(c.area).slice(0, 40) }),
      status: "verified", verifiedAt: post.date.toISOString(), addedAt: now.toISOString(),
      source: post.link, sourceName: post.sourceName, got: false, auto: true,
    };
    if (data.deals.some(x => x.id === d.id) || added.some(x => x.id === d.id)) continue;
    const key = (d.store + " " + d.title).toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").slice(0, 6).join(" ");
    if (added.some(x => (x.store + " " + x.title).toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").slice(0, 6).join(" ") === key)) continue;
    added.push(d);
    if (added.length >= MAX_NEW) break;
  }
  if (added.length >= MAX_NEW) break;
  if (hasAI() && b + BATCH < todo.length) await sleep(5000);
}
for (const i of todo) seen.add(i.link);

// ---------- unwrap other sites' affiliate/short links so the app links straight to the store ----------
// (the app then adds Lowkey Luxe's own affiliate codes from config.json)
const WRAPPED = /(^|\.)(amzn\.to|a\.co|bit\.ly|tinyurl\.com|howl\.me|shop-links\.co|fave\.co|brandcycle\.shop|go\.skimresources\.com|redirect\.viglink\.com|go\.redirectingat\.com|linksynergy\.com|sjv\.io|anrdoezrs\.net|dpbolvw\.net|jdoqocy\.com|tkqlhce\.com|kqzyfj\.com|pjtra\.com|pntra\.com|pjatr\.com|avantlink\.com|shareasale\.com|prf\.hn|ojrq\.net|evyy\.net|ztk5\.net|9nl\.me|narrativ\.com|bam-x\.com|rstyle\.me|liketk\.it|shopstyle\.it|goto\.walmart\.com|goto\.target\.com|georiot\.com|hip2\.co|magik\.ly|go\.magik\.ly|lpages\.co|joinhoney\.com|tidd\.ly|clkmg\.com|mavely\.app|mavelylife\.com|lvnta\.com|shopmy\.us|stylinks\.com|linkby\.com)$/i;
const BAD_END = /(tryprimefree|amazonprime|\/gp\/prime|\/blocked\b|\/signin|\/login|captcha)/i;
async function unwrap(u) {
  try {
    const x = new URL(u), host = x.hostname.replace(/^www\./, "");
    if (!WRAPPED.test(host) && !/^\/(click|redirect|out|go)\b/i.test(x.pathname)) return u;
    const r = await fetch(u, { redirect: "follow", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    const fin = cleanUrl(r.url);
    if (!fin || isBareHome(fin) || WRAPPED.test(domainOf(fin)) || BAD_END.test(fin)) return u;
    return fin;
  } catch { return u; }
}
// For deals that still point at a blog post, open the post and grab its "buy" link to the store.
const STORE_HOSTS = /(^|\.)(amazon\.com|target\.com|walmart\.com|kroger\.com|aldi\.us|foodcity\.com|costco\.com|samsclub\.com|bestbuy\.com|ulta\.com|sephora\.com|bathandbodyworks\.com|kohls\.com|oldnavy\.gap\.com|gap\.com|nike\.com|adidas\.com|homedepot\.com|lowes\.com|walgreens\.com|cvs\.com|dollargeneral\.com|macys\.com|jcpenney\.com|dickssportinggoods\.com|footlocker\.com|woot\.com|ebay\.com|newegg\.com|groupon\.com|ulta\.com|sallybeauty\.com|kohls\.com|nordstromrack\.com|hm\.com|zappos\.com|crocs\.com|underarmour\.com|lego\.com|wayfair\.com|qvc\.com|hsn\.com|chewy\.com|petsmart\.com|michaels\.com|hobbylobby\.com|joann\.com|staples\.com|officedepot\.com|dell\.com|lenovo\.com|hp\.com|samsung\.com|gamestop\.com|bjs\.com|meijer\.com|publix\.com|harristeeter\.com|starbucks\.com|mcdonalds\.com|dunkindonuts\.com|tacobell\.com|wendys\.com|chick-fil-a\.com|krispykreme\.com|regmovies\.com|amctheatres\.com|fandango\.com|ticketmaster\.com)$/i;
async function buyLink(article) {
  try {
    const r = await fetch(article, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return "";
    const html = await r.text();
    const main = html.slice(Math.max(0, html.search(/<article|entry-content|post-content/i)));
    for (const m of main.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/gi)) {
      const h = domainOf(decode(m[1]));
      if (/^(apps|itunes|play)\./.test(h) || /\/(gp\/prime|amazonprime|signup|login|app)\b/i.test(m[1])) continue;
      if (STORE_HOSTS.test(h) || WRAPPED.test(h)) {
        const u = await unwrap(cleanUrl(decode(m[1])));
        if (u && STORE_HOSTS.test(domainOf(u)) && !isBareHome(u) && !BAD_END.test(u)) return u;
      }
    }
  } catch {}
  return "";
}
let unwrapped = 0, direct = 0;
for (let k = 0; k < added.length; k += 6) {
  await Promise.all(added.slice(k, k + 6).map(async d => {
    if (d.url === d.source) {
      const u = await buyLink(d.source);
      if (u) { d.url = u; d.storeDomain = domainOf(u); direct++; }
      return;
    }
    const u = await unwrap(d.url);
    if (u !== d.url) { d.url = u; d.storeDomain = domainOf(u) || d.storeDomain; unwrapped++; }
  }));
}
for (const d of added) {
  const st = STORES.find(([, dom]) => domainOf(d.url).endsWith(dom));
  if (st && d.store !== st[0] && !new RegExp(st[0].replace(/[^a-z]/gi, '.?'), 'i').test(d.title) === false) d.store = st[0];
  else if (st && /^(brandcycle|lvnta|slickdeals|dealnews|hip2save|amzn|bit)/i.test(d.store)) d.store = st[0];
  else if (!st && /^(brandcycle|lvnta|magik|amzn|bit|howl|shopmy)/i.test(d.store) && d.url !== d.source) d.store = domainOf(d.url).split('.')[0].replace(/^./, c => c.toUpperCase());
}
console.log(`Store links: ${direct} found inside posts, ${unwrapped} short/affiliate links unwrapped`);

// ---------- option 2: if a deal still points at a blog, send shoppers to the store's own search ----------
// (the app adds Lowkey Luxe's affiliate code; the blog stays credited as "Found on")
const SEARCH = {
  "amazon.com": q => `https://www.amazon.com/s?k=${q}`,
  "target.com": q => `https://www.target.com/s?searchTerm=${q}`,
  "walmart.com": q => `https://www.walmart.com/search?q=${q}`,
  "kroger.com": q => `https://www.kroger.com/search?query=${q}`,
  "bestbuy.com": q => `https://www.bestbuy.com/site/searchpage.jsp?st=${q}`,
  "ulta.com": q => `https://www.ulta.com/search?search=${q}`,
  "sephora.com": q => `https://www.sephora.com/search?keyword=${q}`,
  "bathandbodyworks.com": q => `https://www.bathandbodyworks.com/search?q=${q}`,
  "kohls.com": q => `https://www.kohls.com/search.jsp?search=${q}`,
  "homedepot.com": q => `https://www.homedepot.com/s/${q}`,
  "lowes.com": q => `https://www.lowes.com/search?searchTerm=${q}`,
  "walgreens.com": q => `https://www.walgreens.com/search/results.jsp?Ntt=${q}`,
  "cvs.com": q => `https://www.cvs.com/search?searchTerm=${q}`,
  "nike.com": q => `https://www.nike.com/w?q=${q}`,
  "adidas.com": q => `https://www.adidas.com/us/search?q=${q}`,
  "dickssportinggoods.com": q => `https://www.dickssportinggoods.com/search/SearchDisplay?searchTerm=${q}`,
  "costco.com": q => `https://www.costco.com/CatalogSearch?keyword=${q}`,
  "samsclub.com": q => `https://www.samsclub.com/s/${q}`,
  "macys.com": q => `https://www.macys.com/shop/featured/${q}`,
  "oldnavy.gap.com": q => `https://oldnavy.gap.com/browse/search.do?searchText=${q}`,
  "dollargeneral.com": q => `https://www.dollargeneral.com/search?q=${q}`,
  "footlocker.com": q => `https://www.footlocker.com/search?query=${q}`,
  "newegg.com": q => `https://www.newegg.com/p/pl?d=${q}`,
};
const BLOGS = /(^|\.)(thefreebieguy|hip2save|southernsavers|krogerkrazy|iheartkroger|moneysavingmom|passionatepennypincher|freestufffinder|thekrazycouponlady|slickdeals|bensbargains|dealnews|eatdrinkdeals|sporked|news\.google|lpages)\./i;
function searchQuery(title, storeName) {
  let t = title
    .replace(/\*[^*]+\*/g, " ")
    .replace(/\b(go|hot|run|wow|score|grab|deal|deals|sale|only|just|as low as|starting at|from|reg\.?|regularly|shipped|free shipping|\+ free s&h|w\/|with|code|coupon|clearance|today only|ends?|price drop|lowest price|off)\b/gi, " ")
    .replace(/\$\s?\d+(\.(\d+|x+))?|\d+%|[()!|:–—]|w\//gi, " ")
    .replace(new RegExp(`\\b(on|at|@)\\s+(${storeName.replace(/[^a-z0-9 ]/gi, ".?")}|amazon|target|walmart|kroger)(\\.com)?\\b`, "gi"), " ")
    .replace(new RegExp(`\\b${storeName.replace(/[^a-z0-9 ]/gi, ".?")}\\b`, "gi"), " ")
    .replace(/\s+/g, " ").trim();
  const words = t.split(" ").filter(w => w.length > 1 && !/^(for|the|and|of|a|an|to|in|is|are|or|per|get|buy|now|each|ea|count|free|value|purchase|reg|event|mega|digital|after|rebate|ibotta)$/i.test(w));
  return words.slice(0, 7).join(" ");
}
let searched = 0;
for (const d of data.deals.concat(added)) {
  if (d.category === "meals" || d.category === "free" || d.category === "fun" || d.local || d.linkType === "search") continue;
  const host = domainOf(d.url || "");
  if (d.url && !BLOGS.test(host + ".") && d.url !== d.source) continue;      // already a direct store link
  const st = STORES.find(([n, dom]) => (d.storeDomain || "").endsWith(dom) || new RegExp(`\\b${n.replace(/[^a-z0-9 ]/gi, ".?")}\\b`, "i").test(d.store + " " + d.title));
  if (!st || !SEARCH[st[1]]) continue;
  const q = searchQuery(d.title, st[0]);
  if (q.split(" ").length < 2) continue;
  d.url = SEARCH[st[1]](encodeURIComponent(q).replace(/%20/g, "+"));
  d.linkType = "search"; d.store = st[0]; d.storeDomain = st[1];
  searched++;
}
console.log(`Store search links added: ${searched}`);

// ---------- retire old deals ----------
const t = today(), cutoff = today(-3);
const age = d => (now - new Date(d.verifiedAt || d.addedAt || 0)) / 864e5;
let retired = 0;
const kept = data.deals.filter(d => {
  if (d.category === "meals") return d.status !== "dead" || age(d) < 10;
  let drop = false;
  if (d.expires && d.expires < cutoff) drop = true;            // ended more than 3 days ago
  else if (d.status === "dead" && age(d) > 3) drop = true;
  else if (!d.expires && d.auto && age(d) > 7) drop = true;    // robot deals with no end date: 1 week
  else if (!d.expires && !d.auto && age(d) > 21) drop = true;  // older hand-checked deals: 3 weeks
  if (drop) retired++;
  return !drop;
}).map(d => (d.expires && d.expires < t && d.status !== "dead" && d.category !== "meals") ? { ...d, status: "dead" } : d);

let deals = [...added, ...kept];
const meals = deals.filter(d => d.category === "meals"), rest = deals.filter(d => d.category !== "meals");
rest.sort((a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0));
deals = [...meals, ...rest.slice(0, 900)];

data.deals = deals;
data.seen = [...seen].slice(-800);
data.lastScan = now.toISOString();
data.summary = `${added.length} new, ${retired} expired${aiFail && !aiOk ? " (rules mode)" : ""}`;
save(data);
console.log(`Done: ${data.summary}. ${deals.length} deals in the app.`);
for (const d of added.slice(0, 10)) console.log(`  + [${d.category}] ${d.store}: ${d.title} ${d.priceText || ""}`);
