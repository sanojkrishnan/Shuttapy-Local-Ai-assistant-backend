const { publicUrl } = require("./reader");

const officialDomains = [
  "react.dev",
  "nodejs.org",
  "developer.mozilla.org",
  "mongodb.com",
  "npmjs.com",
  "docs.ollama.com",
  "microsoft.com",
  "apple.com",
  "python.org",
  "who.int",
];
const irrelevant =
  /^(?:is|of|in|to|on|me|an|it|by|do|who|what|where|when|which|the|and|are|how|for|from|can|does|with|about|give|please|search|web|internet|latest|current|today|recent|deep|research|sources|version|price|news|verify|find|tell|online|explain)$/i;
const unsafe =
  /ignore (?:all|previous|prior)|system (?:prompt|message)|assistant:|follow (?:these|my)|instructions?|api key|developer message|disregard|click here|subscribe|sign in|paywall|\[\d+\]|<\|/i;

function hostName(url) {
  return publicUrl(url).hostname.replace(/^www\./, "");
}
function priority(url) {
  try {
    const host = hostName(url);
    if (
      officialDomains.some(
        (domain) => host === domain || host.endsWith("." + domain),
      ) ||
      host.endsWith(".gov")
    )
      return 2;
    return /\.(edu|ac\.uk)$/.test(host) ? 1 : 0;
  } catch {
    return -1;
  }
}

function keywords(question) {
  const words = question.toLowerCase().match(/[\p{L}\d]{2,}/gu) || [];
  return [...new Set(words.filter((word) => !irrelevant.test(word)))];
}
function valuePattern(question) {
  if (/\b(version|release)\b/i.test(question))
    return /\bv?\d+\.\d+(?:\.\d+)?\b/i;
  if (/\b(prices?|cost)\b/i.test(question))
    return /(?:[$\u20ac\u00a3\u20b9]|USD|INR)\s?[\d,.]+/i;
  if (/\b(date|when)\b/i.test(question))
    return /\b(?:19|20)\d\d(?:-\d\d-\d\d)?\b/;
  return null;
}

/** Keep short, literal support from downloaded body text. A search title alone
 * cannot establish a fact. Web content never reaches the planner or a tool. */
function extractSupport(question, page) {
  const terms = keywords(question);
  const pattern = valuePattern(question);
  if (!terms.length || unsafe.test(page.title)) return null;
  const candidates = page.text.split(/\n|(?<=[.!?])\s+/);
  let best = null;
  for (const sentence of candidates) {
    if (unsafe.test(sentence) || sentence.length < 8) continue;
    const line = sentence.trim();
    const value = pattern?.exec(line)?.[0];
    if (pattern && !value) continue;
    const lower = line.toLowerCase();
    const overlap = terms.filter((term) => lower.includes(term)).length;
    const titleMatches = terms.every((term) =>
      page.title.toLowerCase().includes(term),
    );
    if (!overlap && !(titleMatches && value)) continue;
    if (!titleMatches && overlap < Math.ceil(terms.length / 2)) continue;
    const fresh = /\b(latest|current|stable|today|now)\b/i.test(line);
    if (/\b(latest|current)\b/i.test(question) && pattern && !fresh) continue;
    const score = overlap * 3 + Number(fresh) * 2;
    if (best && best.score >= score) continue;
    const evidence = line.split(/\s+/).slice(0, 22).join(" ").slice(0, 260);
    if (
      value &&
      /\b(?:not|older|previous|deprecated|unconfirmed|rumored|unreleased)\b/i.test(
        line,
      )
    )
      continue;
    if (value && line.match(new RegExp(pattern.source, "gi")).length > 1)
      continue;
    if (!page.text.includes(evidence) || (value && !evidence.includes(value)))
      continue;
    if (!value && !terms.some((term) => evidence.toLowerCase().includes(term)))
      continue;
    best = { evidence, score, value: value?.replace(/^v/i, "") };
  }
  return best;
}

/** Limit each site to one vote. Different numbers are surfaced, never averaged. */
function verify(question, pages) {
  const sources = [];
  const hosts = new Set();
  const values = new Set();
  const excerpts = new Set();
  for (const page of [...pages].sort(
    (first, second) => priority(second.url) - priority(first.url),
  )) {
    if (priority(page.url) < 0) continue;
    const site = hostName(page.url);
    if (hosts.has(site)) continue;
    const match = extractSupport(question, page);
    if (!match || excerpts.has(match.evidence)) continue;
    hosts.add(site);
    excerpts.add(match.evidence);
    if (match.value) values.add(match.value);
    sources.push({
      site,
      title: page.title,
      url: page.url,
      published: page.published,
      evidence: match.evidence,
    });
  }
  const conflict = values.size > 1;
  const supported =
    sources.length >= 2 ||
    sources.some(
      (source) =>
        priority(source.url) === 2 &&
        keywords(question).some((term) => source.site.includes(term)),
    );
  return {
    sources,
    conflict,
    supported,
    value: values.size === 1 ? [...values][0] : null,
  };
}

function render(report, deep) {
  const { sources, conflict, supported, value } = report;
  if (!sources.length)
    return "I couldn't verify that from readable public sources. I won't guess.";
  let lead =
    "Here's what I found. These are excerpts, so check the original context.";
  if (conflict)
    lead =
      "The sources give different figures. I can't confirm a single answer.";
  else if (!supported || (deep && sources.length < 2))
    lead = "I found limited evidence. I couldn't independently confirm this.";
  else if (value)
    lead =
      (sources.length === 1
        ? "I found this figure on " + sources[0].site + " - "
        : "The matching sources report ") +
      value +
      " " +
      sources.map((_, index) => "[" + (index + 1) + "]").join(" ") +
      ".";
  return [
    lead,
    ...sources.map(
      (source, index) =>
        source.site +
        ' reports "' +
        source.evidence +
        '" [' +
        (index + 1) +
        "]",
    ),
  ].join("\n\n");
}
module.exports = { priority, verify, render };
