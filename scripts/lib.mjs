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

// Free AI from GitHub Models (uses the workflow's own GITHUB_TOKEN).
const ENDPOINTS = [
  ["https://models.github.ai/inference/chat/completions", ["openai/gpt-4.1-mini", "openai/gpt-4o-mini"]],
  ["https://models.inference.ai.azure.com/chat/completions", ["gpt-4o-mini"]],
];
let aiNote = false;
export async function ai(system, user, { maxTokens = 3500 } = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("no GITHUB_TOKEN");
  let lastErr;
  for (const [url, models] of ENDPOINTS) for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
          body: JSON.stringify({
            model, temperature: 0.2, max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [{ role: "system", content: system + "\nAnswer with JSON only." }, { role: "user", content: user }],
          }),
        });
        const body = await r.text();
        if (r.status === 429) { console.log(`  AI ${model}: rate limited, waiting`); await sleep(20000); lastErr = new Error("rate limited"); continue; }
        let j; try { j = JSON.parse(body); } catch { j = null; }
        const content = j?.choices?.[0]?.message?.content;
        if (!r.ok || !content) {
          if (!aiNote) { console.log(`  AI ${url} ${model}: HTTP ${r.status} ${r.headers.get("content-type")} ${body.slice(0, 300)}`); }
          lastErr = new Error(`${model} HTTP ${r.status}`); break;
        }
        const out = JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim());
        if (!aiNote) { console.log(`  AI working: ${model}`); aiNote = true; }
        return out;
      } catch (e) { lastErr = e; }
    }
  }
  throw lastErr;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Remove tracking and affiliate junk so links go straight to the store.
const JUNK = /^(utm_|aff|affid|affiliate|tag$|ascsubtag|irclickid|irgwc|clickid|subid|sub_id|cjevent|cjdata|ranmid|ranEAID|ranSiteID|siteID|u1$|sharedid|ref$|ref_|linkCode|linkId|camp|creative|psc|th$|mcid|cid$|gclid|fbclid|dclid|wt\.mc_id)/i;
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
