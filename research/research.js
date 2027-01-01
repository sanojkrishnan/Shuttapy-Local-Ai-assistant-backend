const settings = require("../config/agent");
const { createSearch } = require("./providers");
const { read, publicUrl } = require("./reader");
const { priority, verify, render } = require("./verify");
const web = { ...createSearch(), read };

/** Drain a bounded queue so a slow site doesn't block every other source. */
async function readBatch(urls, run, signal) {
  const pages = [];
  async function worker() {
    while (urls.length) {
      signal.throwIfAborted();
      const url = urls.shift();
      try {
        pages.push(await run("reader", { url }));
      } catch {
        signal.throwIfAborted();
      } // An inaccessible page is never evidence.
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(urls.length, settings.parallel) }, worker),
  );
  return pages;
}

async function research(question, deep, { run, signal, activity }) {
  const pages = [];
  const visited = new Set();
  const depth = deep ? settings.depth : Math.min(settings.depth, 3);
  const subject = question
    .replace(/[?!.]+$/, "")
    .slice(0, settings.maxQuery - 38);
  const queries = [question];
  if (deep)
    queries.push(
      subject + " official primary sources",
      subject + " independent analysis",
    );
  let report;
  for (let round = 0; round <= settings.retries; round++) {
    const results = [];
    const batch =
      round === 0
        ? queries
        : [
            subject +
              [
                " official documentation",
                " independent confirmation",
                " latest primary source",
              ][round - 1],
          ];
    for (const query of batch) {
      try {
        results.push(...(await run("search", { query })));
      } catch {
        signal.throwIfAborted();
      }
    }
    const urls = [];
    for (const item of results.sort(
      (first, second) => priority(second.url) - priority(first.url),
    )) {
      if (priority(item.url) < 0) continue;
      const url = publicUrl(item.url).href;
      if (visited.has(url)) continue;
      visited.add(url);
      urls.push(url);
      if (urls.length === depth) break;
    }
    pages.push(...(await readBatch(urls, run, signal)));
    signal.throwIfAborted();
    activity("Verifying sources");
    report = verify(question, pages);
    if (
      report.supported &&
      !report.conflict &&
      (!deep || report.sources.length >= 2)
    )
      break;
  }
  if (!pages.length)
    return {
      reply:
        "I couldn't read any usable sources. Check the search provider and internet connection.",
      sources: [],
    };
  return { reply: render(report, deep), sources: report.sources };
}
module.exports = { research, web };
