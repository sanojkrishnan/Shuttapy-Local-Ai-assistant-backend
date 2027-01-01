const { parseCommand } = require("./MemoryService");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const paginate = require("../utils/paginate");
const { AppError } = require("../utils/errors");
const config = require("../config/config");
const jobs = new Map();
/**
 * Serialize writes per chat in this single-server installation.
 * @param {string} id Conversation ID.
 * @param {Function} work Async generation or deletion operation.
 * @returns {Promise<unknown>} Result of the operation.
 * @throws {AppError} 409 when another writer owns this conversation.
 */
async function exclusive(id, work) {
  if (jobs.has(id)) throw new AppError("Conversation is busy", 409);
  const job = Promise.resolve().then(work);
  jobs.set(id, job);
  try {
    return await job;
  } finally {
    jobs.delete(id);
  }
}
async function get(id) {
  const chat = await Conversation.findById(id);
  if (!chat) throw new AppError("Conversation not found", 404);
  return chat;
}
async function create(data) {
  const fields = { ...data, model: config.OLLAMA_MODEL };
  return data.creationKey
    ? Conversation.findOneAndUpdate(
        { creationKey: data.creationKey },
        { $setOnInsert: fields },
        { returnDocument: "after", upsert: true },
      )
    : Conversation.create(fields);
}
/** Search literal text only. User input must never become a regex operator. */
async function list({ q: searchText, archived, ...page }) {
  const filter = { archived };
  if (searchText) {
    const pattern = new RegExp(
      searchText.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&"),
      "i",
    );
    const matches = await Message.distinct("conversationId", {
      content: pattern,
    });
    filter.$or = [{ title: pattern }, { _id: { $in: matches } }];
  }
  return paginate(
    Conversation.find(filter)
      .select("-summary -creationKey")
      .sort({ pinned: -1, lastMessageAt: -1, _id: -1 }),
    page,
  );
}
async function messages(id, page) {
  await get(id);
  const result = await paginate(
    Message.find({ conversationId: id }).sort({ _id: -1 }),
    page,
  );
  // Query newest first for pagination, then display each page oldest first.
  result.items.reverse();
  // Clients should not need to know which English phrases have side effects.
  const user = result.items.at(-2);
  const answer = result.items.at(-1);
  result.canRetry =
    page.page === 1 &&
    user?.role === "user" &&
    !user.hasAttachment &&
    answer?.role === "assistant" &&
    user.requestId === answer.requestId &&
    answer.status !== "generating" &&
    !parseCommand(user.content);
  const users=await Message.find({conversationId:id,role:"user",requestId:{$in:result.items.map(item=>item.requestId)}}).lean();
 result.items=result.items.map(item=>{
 const user=users.find(row=>row.requestId===item.requestId);
 return {...(item.toObject?.()||item),retryPrompt:user&&!user.hasAttachment&&!parseCommand(user.content)?user.content:null};
 });
 return result;
}
/** Clear derived history before a change so deleted text cannot return via a checkpoint. */
async function resetSummary(chat){
 await chat.updateOne({$unset:{summary:1,summarizedThrough:1}});
 chat.summary="";
 chat.summarizedThrough=undefined;
}
async function removeMessage(id){
 const message=await Message.findById(id);
 if(!message)return null;
 return exclusive(String(message.conversationId),async()=>{
 const chat=await get(message.conversationId);
 await resetSummary(chat);
 if(message.role==="assistant"){
 // Reserve the original sort position if the user resubmits this turn later.
 await Message.updateOne({conversationId:chat._id,requestId:message.requestId,role:"user"},{deletedAnswerId:message._id});
 }
 if(message.role==="user"&&chat.title===message.content.slice(0,require("../config/chat").generatedTitleLength))await chat.updateOne({title:require("../config/chat").defaultTitle});
 return Message.findByIdAndDelete(id).select("_id");
 });
}
async function remove(id) {
  return exclusive(id, async () => {
    await get(id);
    await Message.deleteMany({ conversationId: id });
    return Conversation.findByIdAndDelete(id);
  });
}
module.exports = {
  exclusive,removeMessage,resetSummary,
  drain: () => Promise.allSettled(jobs.values()),
  create,
  list,
  get,
  messages,
  remove,
  patch: (id, data) =>
    Conversation.findByIdAndUpdate(id, data, {
      returnDocument: "after",
      runValidators: true,
    }),
};
