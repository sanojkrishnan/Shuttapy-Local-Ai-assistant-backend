const https = require("node:https");
const dns = require("node:dns").promises;
const { isIP } = require("node:net");
const ipaddr = require("ipaddr.js");
const robotsParser = require("robots-parser");
const { parse } = require("parse5");
const settings = require("../config/agent");
const userAgent = "ShuttapyReader";

function publicUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !url.hostname.includes(".") ||
    isIP(url.hostname) ||
    /\.(?:local|internal|localhost|home|test)\.?$/i.test(url.hostname)
  )
    throw Error("Public HTTPS hostname required");
  url.hash = "";
  return url;
}

/** Resolve once per request and pin the validated address through the TLS connection.
 * Reject mixed answers so no fallback can select an internal address. */
async function publicAddress(host, resolve = dns.lookup) {
  const records = await resolve(host, { all: true, verbatim: true });
  if (
    !records.length ||
    records.some(
      (record) => ipaddr.process(record.address).range() !== "unicast",
    )
  )
    throw Error("Non-public destination");
  return records.find((record) => record.family === 4) || records[0];
}

async function download(url, signal) {
  const { address, family } = await publicAddress(url.hostname);
  signal.throwIfAborted();
  const response = await new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          signal,
          agent: false,
          family,
          autoSelectFamily: false,
          lookup: (_host, _options, callback) =>
            callback(null, address, family),
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,text/plain",
            "Accept-Encoding": "identity",
          },
        },
        resolve,
      )
      .on("error", reject);
  });
  const status = response.statusCode;
  const location = response.headers.location;
  if (status !== 200) {
    response.destroy();
    return { status, location };
  }
  const type = response.headers["content-type"] || "";
  if (!/^text\/(?:html|plain)\b|^application\/xhtml\+xml/i.test(type)) {
    response.destroy();
    throw Error("Unsupported page format");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > settings.maxPageBytes) throw Error("Page too large");
    chunks.push(chunk);
  }
  return { status, body: Buffer.concat(chunks).toString("utf8") };
}

async function checkRobots(url, signal, get) {
  const robotsUrl = new URL("/robots.txt", url);
  const result = await get(robotsUrl, signal);
  if ([404, 410].includes(result.status)) return;
  if (
    result.status !== 200 ||
    robotsParser(robotsUrl.href, result.body).isAllowed(url.href, userAgent) ===
      false
  )
    throw Error("Access restricted");
}

const excluded = new Set([
  "script",
  "style",
  "svg",
  "nav",
  "footer",
  "aside",
  "iframe",
  "form",
  "button",
  "noscript",
  "template",
  "dialog",
]);
function extractPage(html, url) {
  const blocks = [];
  let title = "",
    published = null;
  function visit(node) {
    if (node.nodeName === "#text") return node.value;
    const tag = node.tagName;
    if (excluded.has(tag)) return "";
    const attributes = Object.fromEntries(
      (node.attrs || []).map((item) => [item.name, item.value]),
    );
    if (
      "hidden" in attributes ||
      attributes["aria-hidden"] === "true" ||
      /(?:^|\s)(ad|ads|advertisement|menu|cookie|sidebar|paywall|sponsor|navigation)(?:\s|$)/i.test(
        [attributes.id, attributes.class, attributes.role].join(" "),
      )
    )
      return "";
    if (
      tag === "meta" &&
      /^(article:published_time|datepublished|date|publishdate)$/i.test(
        attributes.property || attributes.name || attributes.itemprop,
      )
    ) {
      const date = Date.parse(attributes.content);
      if (Number.isFinite(date))
        published = new Date(date).toISOString().slice(0, 10);
    }
    const content = (node.childNodes || [])
      .map(visit)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (tag === "title") title = content;
    if (content && /^(p|li|h[1-4]|tr|pre|blockquote|dd)$/.test(tag)) {
      blocks.push(content);
      return "";
    }
    return tag === "head" ? "" : content;
  }
  const fallback = visit(parse(html));
  const text = (
    blocks.length ? [...new Set(blocks)].join("\n") : fallback
  ).slice(0, 50000);
  if (!text.trim()) throw Error("No readable public content");
  return {
    url,
    title: (title || new URL(url).hostname).slice(0, 200),
    published,
    text,
  };
}

/** Recheck both robots and destination after every redirect. No cookies or credentials. */
async function read(url, signal, get = download) {
  let target = publicUrl(url);
  for (let hop = 0; hop <= settings.maxRedirects; hop++) {
    signal.throwIfAborted();
    await checkRobots(target, signal, get);
    const response = await get(target, signal);
    if (response.status === 200) return extractPage(response.body, target.href);
    if (
      ![301, 302, 303, 307, 308].includes(response.status) ||
      !response.location
    )
      throw Error("Page unavailable");
    target = publicUrl(new URL(response.location, target));
  }
  throw Error("Redirect limit reached");
}
module.exports = { read, publicAddress, publicUrl, extractPage };
