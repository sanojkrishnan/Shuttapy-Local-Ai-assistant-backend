const { randomUUID } = require("node:crypto");
const { Types } = require("mongoose");
const policy = require("../config/chat");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const { AppError } = require("../utils/errors");
const { generate } = require("../agent/orchestrator");
const conversations = require("./LibraryService");
const memory = require("./MemoryService");

async function validateRetry(user) {
  // Never replay a side effect: repeating a forget command could delete another note.
  if (user.hasAttachment)
    throw new AppError("Attach the file again in a new turn", 409);
  if (memory.parseCommand(user.content))
    throw new AppError("Memory commands cannot be repeated", 409);
}

async function updateConversation(chat, user) {
  if (chat.title === policy.defaultTitle) {
    const earlierMessage = await Message.exists({
      conversationId: chat._id,
      role: "user",
      _id: { $lt: user._id },
    });
    if (!earlierMessage) {
      // Recheck the title in case the owner renamed the chat while generation started.
      await Conversation.updateOne(
        { _id: chat._id, title: policy.defaultTitle },
        { title: user.content.slice(0, policy.generatedTitleLength) },
      );
    }
  }
  await chat.updateOne({ lastMessageAt: new Date() });
}

async function beginAnswer(key, model,previous,user) {
  // Allocate both IDs in this process so the assistant sorts after its user.
  const changes={};
 if(previous?.status==="completed"){
 const {content,sources,model,researchMode}=previous;
 changes.$push={versions:{$each:[{content,sources,model,researchMode}],$slice:-5}};
 }
 return Message.findOneAndUpdate(
    { ...key, role: "assistant" },
    {
      ...changes,$setOnInsert: { _id:user.deletedAnswerId||new Types.ObjectId() },
      $set: { status: "generating", content: "", sources: [], model },
      $unset: { durationMs: 1, tokens: 1 },
    },
    { upsert: true, returnDocument: "after" },
  );
}

async function streamAnswer(
  chat,
  user,
  answer,
  { signal, onChunk, activity, attachment, researchMode },
) {
  const startedAt = Date.now();
  let content = "";
  function emit(chunk) {
    signal.throwIfAborted();
    content += chunk;
    onChunk(chunk, String(chat._id));
  }
  try {
    await updateConversation(chat, user);
    signal.throwIfAborted();
    const { tokens, sources = [] } = await generate({
      chat,
      user,
      signal,
      emit,
      activity,
      attachment,
      mode: researchMode,
    });
    signal.throwIfAborted();
    await answer.updateOne({
      content,
      status: "completed",
      tokens,
      sources,
      researchMode,
      durationMs: Date.now() - startedAt,
    });
    await chat.updateOne({ lastMessageAt: new Date() });
    return { sources };
  } catch (error) {
    await answer.updateOne({
      content,
      status: signal.aborted ? "cancelled" : "failed",
      durationMs: Date.now() - startedAt,
    });
    throw error;
  }
}

async function processTurn(conversationId, input) {
  const { requestId, message, regenerate, signal, onChunk } = input;
  const chat = await conversations.get(conversationId);
  const key = { conversationId, requestId };
  const existing = await Message.find(key);
  const previousUser = existing.find((row) => row.role === "user");
  const previousAnswer = existing.find((row) => row.role === "assistant");
  if (previousUser && previousUser.content !== message)
    throw new AppError("Request ID already used", 409);
  if (previousAnswer?.status === "completed" && !regenerate) {
    onChunk(previousAnswer.content, conversationId);
    return { sources: previousAnswer.sources || [] };
  }
  if ((regenerate||previousAnswer) && !previousUser)
    throw new AppError("No answer to regenerate", 409);
  if (previousUser){await validateRetry(previousUser);await conversations.resetSummary(chat);}
 if(input.model&&input.model!==chat.model){
 if(!(await require("../agent/models").installed()).includes(input.model))throw new AppError("Choose an installed local model",400);
 chat.model=input.model;
 await chat.updateOne({model:chat.model});
 }
  signal.throwIfAborted();
  const user =
    previousUser ||
    (await Message.create({
      ...key,
      role: "user",
      content: message,
      hasAttachment: Boolean(input.attachment),
      researchMode: input.researchMode,
      model: chat.model,
    }));
  const answer = await beginAnswer(key,chat.model,previousAnswer,user);
  return streamAnswer(chat, user, answer, input);
}

/**
 * Run one chat turn. Legacy callers without a conversation ID can replay a
 * request safely by supplying the same UUID when they reconnect.
 * @param {{message:string,conversationId?:string,requestId?:string,regenerate?:boolean,
 * signal:AbortSignal,onChunk:Function}} input Validated request with transport callbacks.
 * @returns {Promise<{sources:Array}>} Resolves after the assistant row has been saved.
 * @throws {AppError} Unknown chat, conflicting retry, context overflow or provider failure.
 */
async function makeChat(input) {
  const requestId = input.requestId || randomUUID();
  let conversationId = input.conversationId;
  if (!conversationId) {
    const chat = await conversations.create({ creationKey: requestId });
    conversationId = String(chat._id);
  }
  return conversations.exclusive(conversationId, () =>
    processTurn(conversationId, { ...input, requestId }),
  );
}

module.exports = {
  makeChat,
  drain: conversations.drain,
  recover: () =>
    Message.updateMany({ status: "generating" }, { status: "failed" }),
};
