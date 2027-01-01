const settings = require("../config/agent");
const logger = require("../utils/logger");

function providers({ searx, brave, tavily }) {
  const configured = [];
  if (searx)
    configured.push({
      name: "SearXNG",
      request(query) {
        const url = new URL(searx.replace(/\/$/, "") + "/search");
        url.search = new URLSearchParams({ q: query, format: "json" });
        return [url, {}];
      },
      results: (data) => data.results,
    });
  if (brave)
    configured.push({
      name: "Brave",
      request(query) {
        const url = new URL("https://api.search.brave.com/res/v1/web/search");
        url.searchParams.set("q", query);
        return [url, { headers: { "X-Subscription-Token": brave } }];
      },
      results: (data) => data.web?.results,
    });
  if (tavily)
    configured.push({
      name: "Tavily",
      request(query) {
        return [
          "https://api.tavily.com/search",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + tavily,
            },
            body: JSON.stringify({
              query,
              search_depth: "basic",
              max_results: 10,
            }),
          },
        ];
      },
      results: (data) => data.results,
    });
  return configured;
}

async function readResults(response, provider) {
  if (!response.ok || !response.body) throw Error("Search failed");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > settings.maxPageBytes) throw Error("Large search response");
    chunks.push(chunk);
  }
  const matches =
    provider.results(JSON.parse(Buffer.concat(chunks).toString("utf8"))) || [];
  // Snippets never enter the evidence store.
  return matches
    .filter(
      (item) => typeof item.url === "string" && /^https:\/\//i.test(item.url),
    )
    .slice(0, 12)
    .map((item) => ({
      url: item.url.trim(),
      title: String(item.title || "").trim(),
    }));
}

/** Only administrator-configured endpoints may be internal. Never forward keys on redirects. */
function createSearch(options = settings.providers, request = fetch) {
  const configured = providers(options);
  const cache = new Map();
  async function search(query, signal) {
    signal.throwIfAborted();
    const cached = cache.get(query);
    if (cached?.expires > Date.now()) return cached.items;
    for (const provider of configured) {
      try {
        const [url, init] = provider.request(query);
        const timeout = AbortSignal.timeout(
          Math.floor(settings.toolMs / configured.length),
        );
        const response = await request(url, {
          ...init,
          redirect: "error",
          signal: AbortSignal.any([signal, timeout]),
        });
        const items = await readResults(response, provider);
        if (!items.length) continue;
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(query, { items, expires: Date.now() + settings.cacheMs });
        return items;
      } catch (error) {
        signal.throwIfAborted();
        logger.warn(provider.name + " search failed: " + error.name);
      }
    }
    return [];
  }
  return { available: configured.length > 0, search };
}
module.exports = { createSearch };
