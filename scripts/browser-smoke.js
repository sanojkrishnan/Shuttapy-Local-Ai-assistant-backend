// Optional check for a production build configured with http://localhost:3000.
// Uses a disposable Chrome profile, a unique database and an in-process model.
const { spawn } = require("node:child_process");
const { mkdtempSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { randomUUID } = require("node:crypto");
const express = require("express");
const http = require("node:http");
const mongoose = require("mongoose");
const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve("http://127.0.0.1:" + server.address().port),
    );
  });
const db = "shuttapy_smoke_" + randomUUID().replaceAll("-", "");
let chrome;
async function startTestServer() {
  const app = express(),
    model = express();
  const server = http.createServer(app);
  const origin = await listen(server);
  model.post("/api/show", (_request, response) =>
    response.json({ capabilities: [] }),
  );
  model.post("/api/chat", (req, res) => {
    res.write('{"message":{"content":"smoke-start"}}\n');
    setTimeout(
      () => res.end('{"message":{"content":"-done"},"done":true}\n'),
      2500,
    );
  });
  model.get("/api/tags", (req, res) =>
    res.json({ models: [{ name: "mock" }] }),
  );
  Object.assign(process.env, {
    NODE_ENV: "test",
    CORS_STR: origin,
    OLLAMA_URL: await listen(http.createServer(model)),
    OLLAMA_MODEL: "mock",
    MONGO_URI: "mongodb://127.0.0.1:27017/" + db,
  });
  await mongoose.connect(process.env.MONGO_URI);
  require("../utils/socket").initializeSocket(server);
  require("../middlewares/setup").setupMiddleware(app);
  app.use("/api", require("../routes/library"));
  app.use("/api/chat", require("../routes/chatRoute"));
  app.get("/api/system/update", (req, res) =>
    res.json({ data: { ollama: { models: [] } } }),
  );
  const dist = join(__dirname, "../../Shuttapy/dist");
  app.get(/^\/assets\/[\w-]+\.js$/, (req, res) => {
    const js = readFileSync(join(dist, req.path), "utf8");
    if (!js.includes("http://localhost:3000")) return res.sendStatus(400);
    res.type("js").send(js.replaceAll("http://localhost:3000", origin));
  });
  app.use(express.static(dist));
  return origin;
}

// Chrome exchanges null-delimited JSON over child process pipes 3 and 4.
function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), "shuttapy-browser-"));
  chrome = spawn(
    process.env.CHROME_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    [
      "--headless",
      "--disable-background-networking",
      "--no-first-run",
      "--user-data-dir=" + profile,
      "--remote-debugging-pipe",
      "about:blank",
    ],
    {
      windowsHide: true,
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    },
  );
  chrome.on("error", (error) => {
    console.error("Could not launch Chrome:", error.code);
    finish(1);
  });
  let sequence = 0,
    buffer = "",
    sessionId;
  const pendingCommands = new Map();
  chrome.stdio[4].setEncoding("utf8").on("data", (chunk) => {
    const parts = (buffer + chunk).split("\0");
    buffer = parts.pop();
    for (const line of parts) {
      const message = JSON.parse(line);
      const command = pendingCommands.get(message.id);
      if (command) {
        if (message.error) command.reject(new Error(message.error.message));
        else command.resolve(message.result);
      }
      pendingCommands.delete(message.id);
      if (message.method === "Runtime.exceptionThrown")
        console.error("Browser reported a runtime exception");
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pendingCommands.set(++sequence, { resolve, reject });
      chrome.stdio[3].write(
        JSON.stringify({ id: sequence, method, params, sessionId }) + "\0",
      );
    });
  return {
    call,
    attach: (id) => {
      sessionId = id;
    },
  };
}

async function run() {
  const origin = await startTestServer();
  const { call, attach } = launchChrome();
  const { targetId } = await call("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await call("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  attach(sessionId);
  await call("Runtime.enable");
  await call("Network.enable");
  await call("Network.setBlockedURLs", { urls: ["https://*"] });
  const resize = (width, height) =>
    call("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  await resize(1440, 900);
  await call("Page.addScriptToEvaluateOnNewDocument", {
    source: "sessionStorage.setItem('introShown','true')",
  });
  await call("Page.navigate", { url: origin });
  const evaluate = async (expression) =>
    (await call("Runtime.evaluate", { expression, returnByValue: true }))
      ?.result?.value;
  async function until(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await sleep(100);
    }
    throw Error("Timed out waiting for " + expression);
  }
  await until("document.querySelector('textarea[aria-label=Message]')!=null");
  await evaluate(
    "const field=document.querySelector('textarea[aria-label=Message]');field.focus()",
  );
  await call("Input.insertText", { text: "browser prompt" });
  await evaluate(
    "document.querySelector('[aria-label=\"Send message\"]').click()",
  );
  await until("document.body.innerText.includes('smoke-start')");
  await evaluate(
    "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='New chat').click()",
  );
  await until("!document.body.innerText.includes('smoke-start')");
  await sleep(2700);
  if (await evaluate("document.body.innerText.includes('smoke-start')"))
    throw Error("Stream crossed chats");
  await evaluate(
    "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='browser prompt').click()",
  );
  await until("document.body.innerText.includes('smoke-start-done')");
  await evaluate("window.beforeRefresh=true");
  await call("Page.reload");
  await until("!window.beforeRefresh");
  await until("document.body.innerText.includes('smoke-start-done')");
  await checkSidebars({ call, evaluate, until, resize });
}

async function checkSidebars({ call, evaluate, until, resize }) {
  const screenshots = process.argv.includes("--screenshots")
    ? mkdtempSync(join(tmpdir(), "shuttapy-ui-"))
    : null;
  if (screenshots) console.log("Screenshots", screenshots);
  async function capture(name) {
    if (!screenshots) return;
    const result = await call("Page.captureScreenshot", { format: "png" });
    require("node:fs").writeFileSync(
      join(screenshots, name + ".png"),
      Buffer.from(result.data, "base64"),
    );
  }
  const click = async (selector) => {
    const element = "document.querySelector(" + JSON.stringify(selector) + ")";
    await until(element + "?.getClientRects().length > 0");
    await evaluate(element + ".click()");
  };
  const press = (key) =>
    call("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: key,
      windowsVirtualKeyCode: key === "Escape" ? 27 : 13,
    });
  async function action(title, label) {
    await click('[aria-label="Actions for ' + title + '"]');
    await until("document.querySelector(':popover-open')?.style.top");
    await until(
      "(()=>{const rect=document.querySelector(':popover-open').getBoundingClientRect();return rect.top>=0 && rect.bottom<=innerHeight && rect.right<=innerWidth})()",
    );
    await click(':popover-open [title="' + label + '"]');
  }
  await click('[title="Search conversations"]');
  await until("document.activeElement.placeholder==='Search chats'");
  await call("Input.insertText", { text: "no matching title" });
  await until("document.body.innerText.includes('No matching conversations')");
  await press("Escape");
  await until("document.activeElement.title==='Search conversations'");
  await click('[title="Rename browser prompt"]');
  await until("document.activeElement.name==='titleInput'");
  await call("Input.insertText", { text: "Renamed with keyboard" });
  await press("Enter");
  await click('[title="Rename Renamed with keyboard"]');
  await until("document.activeElement.name==='titleInput'");
  const title = "Project discussion " + "X".repeat(110);
  await call("Input.insertText", { text: title });
  await until("document.querySelector('[name=titleInput]').value.length===129");
  await click('[title="Save title"]');
  await action(title, "Pin");
  await until(
    "document.querySelector('#conversation-list h3')?.innerText==='Pinned'",
  );
  await until(
    "document.querySelector('#conversation-list').scrollWidth<=document.querySelector('#conversation-list').clientWidth",
  );
  await click('[aria-label="Memory"]');
  await click("#memory-details button:not([role])");
  await until("document.activeElement.name==='content'");
  await call("Input.insertText", { text: "Sample memory ".repeat(14) });
  await evaluate(
    "document.querySelector('#memory-details form').requestSubmit()",
  );
  await until(
    "document.querySelector('[aria-label=\"1 saved memories\"]')!=null",
  );
  await click('[title="Expand memory"]');
  await click('[title="Use preference memory"]');
  await until(
    `document.querySelector('[title="Use preference memory"]').ariaChecked==='false'`,
  );
  await click('[title="Use preference memory"]');
  await until(
    `document.querySelector('[title="Use preference memory"]').ariaChecked==='true'`,
  );
  await click('[title="Edit memory"]');
  await evaluate(
    "document.querySelector('#memory-details textarea').value='Edited memory';document.querySelector('#memory-details form').requestSubmit()",
  );
  await until(
    "document.querySelector('#memory-details').innerText.includes('Edited memory')",
  );
  await click('[aria-label="Use memories"]');
  await until(
    "document.querySelector('[aria-label=\"Use memories\"]').ariaChecked==='false'",
  );
  await click('[aria-label="Use memories"]');
  await until(
    "document.querySelector('[aria-label=\"Use memories\"]').ariaChecked==='true'",
  );
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  if (await evaluate("document.documentElement.classList.contains('dark')"))
    await click('[aria-label="Toggle theme"]');
  await until(
    "!document.documentElement.classList.contains('dark') && !document.querySelector('.theme-explode')",
  );
  await until("!document.querySelector('.fixed.inset-0.z-50')");
  await capture("light");
  await click('[aria-label="Toggle theme"]');
  await until(
    "document.documentElement.classList.contains('dark') && !document.querySelector('.theme-explode')",
  );
  await capture("dark");
  await action(title, "Unpin");
  await until("!document.querySelector('#conversation-list h3')");
  await action(title, "Archive");
  await until("!document.querySelector('[title^=\"Project discussion\"]')");
  await click('[aria-controls="conversation-list"]');
  await action(title, "Restore");
  await until("document.body.innerText.includes('No archived chats')");
  await click('[aria-controls="conversation-list"]');
  // Confirm only in this isolated, disposable browser session.
  await evaluate("window.confirm=()=>true");
  await action(title, "Delete");
  await until("!document.querySelector('[title^=\"Project discussion\"]')");
  await click('[title="Delete memory"]');
  await until("document.body.innerText.includes('No saved memories yet')");
  await resize(390, 844);
  await click('[aria-label="Toggle history"]');
  await until("document.querySelector('#conversation-list').clientWidth>0");
  await capture("mobile");
  await click('[aria-label="Toggle history"]');
  await click('[title="Open activity and memory"]');
  await until(
    "document.querySelector('#memory-details').getBoundingClientRect().width>0",
  );
  await capture("drawer");
  console.log(
    "PASS: chat streaming and refresh, search, actions, popover placement, themes, memory CRUD and mobile drawer",
  );
}
async function finish(code) {
  chrome?.kill();
  if (mongoose.connection.name === db) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  process.exit(code);
}
setTimeout(() => {
  console.error("Browser timeout");
  finish(1);
}, 120000);
run().then(
  () => finish(0),
  (error) => {
    console.error(error.message);
    finish(1);
  },
);
