const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const http = require("node:http");
const express = require("express");
const uri =
  "mongodb://127.0.0.1:27017/shuttapy_test_" + randomUUID().replaceAll("-", "");
Object.assign(process.env, {
  NODE_ENV: "test",
  MONGO_URI: uri,
  OLLAMA_MODEL: "mock",
  CONTEXT_WINDOW: "1536",
  RESPONSE_TOKENS: "256",
  SYSTEM_PROMPT: "Test",
  SHUTTAPY_MODELFILE: "",
  SEARXNG_URL: "",
  BRAVE_SEARCH_KEY: "",
  TAVILY_API_KEY: "",
});
let api,
  mock,
  apiOrigin,
  upstreamClosed = false,
  sendMalformedResponse = false;
const modelPrompts = [];
const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve("http://127.0.0.1:" + server.address().port),
    ),
  );
before(async () => {
  const model = express();
  model.use(express.json());
  model.get("/api/tags", (req, res) =>
    res.json({ models: [{ name: "mock" }] }),
  );
  model.post("/api/show", (_request, response) =>
    response.json({ capabilities: [] }),
  );
  model.post("/api/chat", (req, res) => {
    const { messages } = req.body;
    modelPrompts.push(messages);
    const question = messages.at(-1).content;
    res.write(JSON.stringify({ message: { content: "Part" } }) + "\n");
    if (question === "slow") {
      res.once("close", () => (upstreamClosed = true));
      return;
    }
    if (sendMalformedResponse) {
      sendMalformedResponse = false;
      return setTimeout(() => res.end("invalid\n"), 30);
    }
    res.end(
      JSON.stringify({
        message: { content: " two" },
        done: true,
        eval_count: 2,
      }),
    );
  });
  mock = http.createServer(model);
  process.env.OLLAMA_URL = await listen(mock);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  const app = express();
  require("../middlewares/setup").setupMiddleware(app);
  app.use("/api", require("../routes/library"));
  app.use("/api/chat", require("../routes/chatRoute"));
  app.use(require("../middlewares/errorHandler").errorHandler);
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.init()),
  );
  api = http.createServer(app);
  apiOrigin = await listen(api);
});
after(async () => {
  for (const server of [api, mock]) {
    server?.close();
    server?.closeAllConnections();
  }
  if (mongoose.connection.name === uri.split("/").pop())
    await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
async function json(path, data, method = data ? "POST" : "GET") {
  const response = await fetch(apiOrigin + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  assert.ok(response.ok, JSON.stringify(body));
  return body.data;
}
const conversationPath = "/api/conversations";
const createConversation = async () => (await json(conversationPath, {}))._id;
const requestReply = (
  conversationId,
  message,
  requestId = randomUUID(),
  regenerate = false,
) =>
  fetch(apiOrigin + "/api/chat/fetch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, message, requestId, regenerate }),
  });
async function readReply(...args) {
  const response = await requestReply(...args);
  assert.equal(response.status, 200);
  return response.text();
}
const history = async (id) =>
  (await json(conversationPath + "/" + id + "/messages")).items;
test("health, origin guard and local model probe", async () => {
  assert.equal((await fetch(apiOrigin + "/health")).status, 200);
  assert.equal(
    (
      await fetch(apiOrigin + "/health", {
        headers: { Origin: "https://untrusted.example" },
      })
    ).status,
    403,
  );
  assert.ok(
    (await require("../services/ShuttapyHealthCheckService").getStatus()).ready,
  );
});
test("history survives reconnect, ordered, isolated, searchable and deleted", async () => {
  const id = await createConversation(),
    otherChatId = await createConversation(),
    requestId = randomUUID();
  assert.equal(await readReply(id, "unique prompt", requestId), "Part two");
  await mongoose.disconnect();
  await mongoose.connect(uri);
  assert.equal((await history(id)).length, 2);
  await readReply(id, "unique prompt", requestId);
  await readReply(id, "follow up");
  assert.deepEqual(
    modelPrompts
      .at(-1)
      .slice(1)
      .map((message) => message.content),
    ["unique prompt", "Part two", "follow up"],
  );
  await readReply(otherChatId, "alone");
  assert.equal(modelPrompts.at(-1).length, 2);
  await json(
    conversationPath + "/" + id,
    { title: "Changed", pinned: true },
    "PATCH",
  );
  assert.equal((await json(conversationPath + "?q=unique")).items[0]._id, id);
  assert.equal(
    (await json(conversationPath + "/" + id + "/messages?limit=2")).more,
    true,
  );
  await json(conversationPath + "/" + id, undefined, "DELETE");
  assert.equal(
    await mongoose.model("Message").countDocuments({ conversationId: id }),
    0,
  );
});
test("explicit memory, matching across conversations, toggle and forget", async () => {
  const id = await createConversation(),
    otherChatId = await createConversation();
  await readReply(id, "Remember that my project uses React Native.");
  await readReply(otherChatId, "Which project?");
  assert.match(modelPrompts.at(-1)[0].content, /React Native/);
  await json("/api/memories/settings", { enabled: false }, "PATCH");
  await readReply(otherChatId, "Which project?");
  assert.doesNotMatch(modelPrompts.at(-1)[0].content, /React Native/);
  await json("/api/memories/settings", { enabled: true }, "PATCH");
  await readReply(id, "Forget that my project uses React Native.");
  assert.equal((await json("/api/memories")).items.length, 0);
});
test("context bounded and summary persisted", async () => {
  const id = await createConversation();
  for (let i = 0; i < 6; i++) {
    assert.equal(await readReply(id, String(i) + "a".repeat(320)), "Part two");
    assert.match(modelPrompts.at(-1)[0].content, /You are Shuttapy/);
    assert.ok(
      modelPrompts
        .at(-1)
        .reduce(
          (total, message) => total + Buffer.byteLength(message.content) + 16,
          0,
        ) <= 1280,
    );
  }
  assert.ok((await json(conversationPath + "/" + id)).summary);
});
test("malformed generation, retry, replay and regeneration use one pair", async () => {
  const id = await createConversation(),
    requestId = randomUUID();
  sendMalformedResponse = true;
  await assert.rejects(async () =>
    (await requestReply(id, "retry", requestId)).text(),
  );
  assert.equal((await history(id))[1].status, "failed");
  for (const regenerate of [false, false, true])
    await readReply(id, "retry", requestId, regenerate);
  const messages = await history(id);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].status, "completed");
});
test("disconnect aborts upstream and retains partial output", async () => {
  const id = await createConversation();
  const reader = (await requestReply(id, "slow")).body.getReader();
  await reader.read();
  await reader.cancel();
  await require("../services/ChatService").drain();
  for (let i = 0; i < 50 && !upstreamClosed; i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(upstreamClosed);
  const [, answer] = await history(id);
  assert.equal(answer.status, "cancelled");
  assert.equal(answer.content, "Part");
});

test("memory CRUD, duplicate normalization, archive and literal search", async () => {
  const url = "/api/memories";
  const item = await json(url, { category: "coding", content: "Prefer JS" });
  await assert.rejects(
    json(url, { category: "coding", content: "prefer  JS." }),
    /already exists/,
  );
  await json(url + "/" + item._id, { content: "Prefer CSS" }, "PATCH");
  const id = await createConversation();
  assert.match(
    await readReply(id, "What do you remember about me?"),
    /Prefer CSS/,
  );
  await readReply(id, "Forget my previous coding preference.");
  assert.equal((await json(url)).items.length, 0);
  await json(
    conversationPath + "/" + id,
    { title: "a [test] title", archived: true },
    "PATCH",
  );
  assert.equal(
    (await json(conversationPath + "?q=%5Btest%5D&archived=true")).items[0]._id,
    id,
  );
  await json(conversationPath + "/" + id, { archived: false }, "PATCH");
  assert.equal(
    (await json(conversationPath + "?q=%5Btest%5D")).items[0]._id,
    id,
  );
});
test(
  "actual server restart recovers interrupted turns",
  { timeout: 45000 },
  async () => {
    const { fork } = require("node:child_process");
    const { once } = require("node:events");
    const id = await createConversation();
    await readReply(id, "survive restart");
    const original = apiOrigin;
    for (let i = 0; i < 2; i++) {
      const child = fork(require.resolve("../server"), [], {
        env: { ...process.env, PORT: "0" },
        silent: true,
      });
      child.stdout.resume();
      child.stderr.resume();
      const exit = once(child, "exit");
      try {
        const [port] = await Promise.race([
          once(child, "message"),
          exit.then(() => {
            throw Error("Server exited early");
          }),
        ]);
        apiOrigin = "http://127.0.0.1:" + port;
        const items = await history(id);
        assert.equal(items[0].content, "survive restart");
        if (!i)
          await mongoose
            .model("Message")
            .updateOne({ _id: items[1]._id }, { status: "generating" });
        else assert.equal(items[1].status, "failed");
      } finally {
        apiOrigin = original;
        if (child.connected) child.disconnect();
        await exit;
      }
    }
  },
);
test("relative backend imports use exact case", () => {
  const fs = require("node:fs"),
    path = require("node:path");
  const root = path.resolve(__dirname, "..");
  for (const dir of [
    ".",
    "config",
    "controller",
    "routes",
    "services",
    "utils",
    "middlewares",
    "validation",
    "models",
  ]) {
    const folder = path.join(root, dir);
    for (const file of fs
      .readdirSync(folder)
      .filter((fileName) => fileName.endsWith(".js"))) {
      const code = fs.readFileSync(path.join(folder, file), "utf8");
      for (const [, relative] of code.matchAll(
        /require\(["'](\.[^"']+)["']\)/g,
      )) {
        const target = path.resolve(folder, relative);
        const names = fs.readdirSync(path.dirname(target));
        assert.ok(
          [path.basename(target), path.basename(target) + ".js"].some(
            (candidate) => names.includes(candidate),
          ),
          file + " -> " + relative,
        );
      }
    }
  }
});

test("compatibility stream, duplicate request ID and oversized input", async () => {
  const requestId = randomUUID();
  const first = await requestReply(undefined, "standalone", requestId);
  const id = first.headers.get("x-conversation-id");
  assert.ok(id);
  assert.equal(await first.text(), "Part two");
  const replay = await requestReply(undefined, "standalone", requestId);
  assert.equal(replay.headers.get("x-conversation-id"), id);
  assert.equal(await replay.text(), "Part two");
  assert.equal((await history(id)).length, 2);
  const before = modelPrompts.length;
  assert.equal((await requestReply(id, "x".repeat(1800))).status, 413);
  assert.equal(modelPrompts.length, before);
  await readReply(id, "continue");
  assert.ok(
    !modelPrompts.at(-1).some((message) => message.content.includes("xxxx")),
  );
});

test("retry eligibility comes from the server and memory commands stay out of later prompts", async () => {
  const id = await createConversation();
  const path = conversationPath + "/" + id + "/messages";
  await readReply(id, "Remember that my project uses SQLite.");
  assert.equal((await json(path)).canRetry, false);
  await readReply(id, "Forget that my project uses SQLite.");
  await readReply(id, "What project?");
  assert.equal((await json(path)).canRetry, true);
  assert.doesNotMatch(
    JSON.stringify(modelPrompts.at(-1)),
    /SQLite|Memory saved/,
  );
});

test("malformed JSON has a traceable error without echoing the request", async () => {
  const response = await fetch(apiOrigin + conversationPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"private":"sample-secret"',
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.statusCode, response.status);
  assert.ok(body.requestId);
  assert.doesNotMatch(JSON.stringify(body), /sample-secret|stack/);
});

test("event stream and temporary code inspection", async () => {
  const conversationId = await createConversation();
  async function events(body) {
    const response = await fetch(apiOrigin + "/api/chat/fetch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
      },
      body: JSON.stringify({ conversationId, ...body }),
    });
    return (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  }
  const math = await events({ message: "Calculate 8392 * 7291" });
  assert.ok(math.some((event) => event.label === "Running calculation"));
  assert.equal(math.at(-1).type, "done");
  assert.match(math.find((event) => event.type === "text").chunk, /61186072/);
  const file = await events({
    message: "Explain this coding error",
    attachment: { name: "sample.js", content: "const attachedOnly = ;" },
  });
  assert.equal(file.at(-1).type, "done");
  assert.match(modelPrompts.at(-1).at(-1).content, /attachedOnly/);
  assert.doesNotMatch(
    JSON.stringify(await history(conversationId)),
    /attachedOnly/,
  );
});

test("verified citations survive history reload and stay out of later prompts", async () => {
  const { web } = require("../research/research");
  const original = { ...web };
  const url = "https://react.dev/versions";
  const id = await createConversation();
  try {
    Object.assign(web, {
      available: true,
      search: async () => [{ url, title: "React" }],
      read: async () => ({
        url,
        title: "React Versions",
        published: null,
        text: "Latest version: 1.2.3",
      }),
    });
    assert.match(
      await readReply(id, "What is the latest React version?"),
      /\[1\]/,
    );
    const saved = (await history(id)).at(-1);
    assert.equal(saved.sources[0].url, url);
    assert.equal(saved.sources[0].evidence, "Latest version: 1.2.3");
    await readReply(id, "follow up");
    assert.doesNotMatch(JSON.stringify(modelPrompts.at(-1)), /1\.2\.3/);
  } finally {
    Object.assign(web, original);
  }
});
