const policy = require("../config/chat");
const { Memory, Settings } = require("../models/Memory");
const { AppError } = require("../utils/errors");
const paginate = require("../utils/paginate");

const localProfile = "local";
const stopWords = new Set([
  "what",
  "how",
  "the",
  "this",
  "that",
  "are",
  "you",
  "about",
  "can",
  "and",
  "for",
  "with",
  "from",
  "does",
  "have",
  "your",
]);
const meaningfulWords = /[\p{L}\d]{3,}/gu;

function normalize(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "");
}

function inferCategory(text) {
  if (/cod(e|ing)|programming/i.test(text)) return "coding";
  if (/project/i.test(text)) return "project";
  if (/prefer|like/i.test(text)) return "preference";
  if (/always|never/i.test(text)) return "instruction";
  return "personal";
}

async function isEnabled() {
  const settings = await Settings.findById(localProfile).lean();
  return settings?.enabled !== false;
}

async function list(page) {
  const query = Memory.find()
    .select("-normalized")
    .sort({ updatedAt: -1, _id: -1 });
  const records = await paginate(query, page);
  return { ...records, enabled: await isEnabled() };
}

/**
 * Create or edit an explicitly requested note. The unique normalized index
 * enforces duplicate detection even when two requests arrive together.
 * @param {object} data Validated memory fields.
 * @param {string} [id] Existing note to edit.
 * @returns {Promise<object|null>} Stored note or null for an unknown ID.
 * @throws {AppError} Empty content. MongoDB reports duplicates with code 11000.
 */
async function save(data, id) {
  const changes = { ...data };
  if (data.content !== undefined) {
    changes.normalized = normalize(data.content);
    if (!changes.normalized) throw new AppError("Provide a memory", 400);
  }
  if (!id) return Memory.create(changes);
  return Memory.findByIdAndUpdate(id, changes, {
    returnDocument: "after",
    runValidators: true,
  });
}

function relevanceScore(note, queryWords) {
  // Explicit preferences can apply even when the prompt uses different words.
  let score = ["instruction", "preference"].includes(note.category) ? 1 : 0;
  const words = note.normalized.match(meaningfulWords) || [];
  for (const word of new Set(words)) {
    if (!stopWords.has(word) && queryWords.has(word)) score++;
  }
  return score;
}

/**
 * Keep retrieval bounded on local hardware. Replace this function if a future
 * embedding index becomes available; callers only need ranked strings.
 * @param {string} text Current prompt.
 * @returns {Promise<string[]>} Enabled notes, ranked with recent ties first.
 */
async function relevant(text) {
  if (!(await isEnabled())) return [];
  const queryWords = new Set(normalize(text).match(meaningfulWords));
  const notes = await Memory.find({ enabled: true })
    .sort({ updatedAt: -1 })
    .limit(policy.memoryCandidates)
    .lean();
  return notes
    .map((note) => ({
      content: note.content,
      score: relevanceScore(note, queryWords),
    }))
    .filter((match) => match.score > 0)
    .sort((first, second) => second.score - first.score)
    .slice(0, policy.selectedMemories)
    .map((match) => match.content);
}

/** One parser governs execution, retry protection and exclusion from model history. */
function parseCommand(text) {
  const remember = text.match(/^remember (?:that )?(.+)$/i);
  if (remember) return { action: "save", content: remember[1] };
  const forget = text.match(/^forget (.+)$/i);
  if (forget) return { action: "remove", content: forget[1] };
  if (/^what do you remember about me[?.!]*$/i.test(text))
    return { action: "list" };
  return null;
}

async function remember(content) {
  if (content.length > policy.memoryLimit)
    return "Memory must be at most " + policy.memoryLimit + " characters.";
  try {
    await save({ content, category: inferCategory(content) });
    return "Memory saved.";
  } catch (error) {
    if (error.code === 11000) return "Already remembered.";
    throw error;
  }
}

async function forget(target) {
  const latestCoding = /^my (?:previous |last )?coding preference[.!]?$/i.test(
    target,
  );
  const filter = latestCoding
    ? { category: "coding" }
    : { normalized: normalize(target.replace(/^that /i, "")) };
  const removed = await Memory.findOneAndDelete(filter, {
    sort: { updatedAt: -1 },
  });
  return removed
    ? "Memory removed."
    : "No matching memory. Use Memory to select one.";
}

/** @param {string} text User input. @returns {Promise<string|null>} Null delegates to the model. */
async function command(text) {
  const request = parseCommand(text);
  if (!request) return null;
  if (!(await isEnabled())) return "Personal memory is disabled.";
  if (request.action === "save") return remember(request.content);
  if (request.action === "remove") return forget(request.content);
  const notes = await Memory.find({ enabled: true })
    .sort({ updatedAt: -1 })
    .limit(policy.memoryListLimit)
    .lean();
  return (
    notes.map((note) => "- " + note.content).join("\n") ||
    "No enabled memories."
  );
}

module.exports = {
  list,
  save,
  relevant,
  command,
  parseCommand,
  remove: (id) => Memory.findByIdAndDelete(id),
  updateSettings: (data) =>
    Settings.findByIdAndUpdate(localProfile, data, {
      upsert: true,
      returnDocument: "after",
    }),
};
