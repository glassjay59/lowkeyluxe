// Shared helpers for the Lowkey Luxe robots. No packages needed (Node 20).
import fs from "node:fs";

export const FILE = new URL("../deals.json", import.meta.url);
export const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export function load() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return { deals: [] }; }
}
export function save(data) {
  fs.writeFileSync(FILE, JSON.stringify(data, null, 0).replace(/\},\{"/g, '},\n{"') + "\n");
}

// Today in Knoxville (Eastern time) as YYYY-MM-DD.
export function today(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
}

// Optional AI. GitHub Models (the old free option) was retired in 2026, so AI is OFF unless
// the repo has an AI_KEY secret (e.g. a free Google Gemini key from aistudio.google.com).
// Without it the robots use built-in rules. AI_URL / AI_MODEL repo variables can override the defaults.
const AI_URL = process.env.AI_URL || "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const AI_MODEL = process.env.AI_MODEL || "gemini-2.5-flash";
let aiNote = false;
export const hasAI = () => !!process.env.AI_KEY;
export async function ai(system, user, { maxTokens = 3500 } = {}) {
  if (!process.env.AI_KEY) throw new Error("no AI_KEY secret, using rules");
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(AI_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.AI_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: AI_MODEL, temperature: 0.2, max_tokens: maxTokens,
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: system + "\nAnswer with JSON only." }, { role: "user", content: user }],
        }),
      });
      const body = await r.text();
      if (r.status === 429) { console.log("  AI rate limited, waiting"); await sleep(30000); lastErr = new Error("rate limited"); continue; }
      let j; try { j = JSON.parse(body); } catch { j = null; }
      const content = j?.choices?.[0]?.message?.content;
      if (!r.ok || !content) { console.log(`  AI ${AI_MODEL}: HTTP ${r.status} ${body.slice(0, 300)}`); throw new Error(`AI HTTP ${r.status}`); }
      const out = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim());
      if (!aiNote) { console.log(`  AI working: ${AI_MODEL}`); aiNote = true; }
      return out;
    } catch (e) { lastErr = e; if (/HTTP 4/.test(e.message)) break; }
  }
  throw lastErr;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Remove tracking and affiliate junk so links go straight to the store.
const JUNK = /^(lv$|aa_|channelId|plpRedirect|cm_mmc|cm_|language$|gaOptInStatus|_encoding|smid|pd_rd_|pf_rd_|content-id|utm_|aff|affid|affiliate|tag$|ascsubtag|irclickid|irgwc|clickid|subid|sub_id|cjevent|cjdata|ranmid|ranEAID|ranSiteID|siteID|u1$|sharedid|ref$|ref_|linkCode|linkId|camp|creative|psc|th$|mcid|cid$|gclid|fbclid|dclid|wt\.mc_id)/i;
export function cleanUrl(u) {
  try {
    const url = new URL(u);
    // unwrap common redirect wrappers (?u= / ?url= / ?murl=)
    for (const k of ["u", "url", "murl", "destination", "dest", "target"]) {
      const v = url.searchParams.get(k);
      if (v && /^https?:\/\//.test(v) && !/amazon\.|target\.|walmart\./.test(url.hostname)) return cleanUrl(v);
    }
    for (const k of [...url.searchParams.keys()]) if (JUNK.test(k)) url.searchParams.delete(k);
    url.hash = "";
    return url.toString();
  } catch { return ""; }
}
export function isBareHome(u) {
  try { const x = new URL(u); return (x.pathname === "/" || x.pathname === "") && !x.search; } catch { return true; }
}
export function domainOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; }
}
export function slug(s, n = 40) {
  return String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, n).replace(/-$/, "");
}
export const decode = s => String(s ?? "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;|&rsquo;|&lsquo;/g, "'").replace(/&ldquo;|&rdquo;/g, '"').replace(/&ndash;|&mdash;/g, "-").replace(/&hellip;/g, "...");
export const strip = s => decode(decode(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
