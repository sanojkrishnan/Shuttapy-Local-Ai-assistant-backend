const policy = require("../config/chat");
const { Schema, model } = require("mongoose");
const conversationSchema = new Schema(
  {
    title: {
      type: String,
      trim: true,
      maxlength: policy.titleLimit,
      default: policy.defaultTitle,
      required: true,
    },
    model: { type: String, required: true },
    mode: { type: String, default: "chat", required: true },
    lastMessageAt: { type: Date, default: Date.now },
    archived: { type: Boolean, default: false },
    pinned: { type: Boolean, default: false },
    summary: { type: String, default: "" },
    // History before this checkpoint has already been folded into the summary.
    summarizedThrough: Schema.Types.ObjectId,
    creationKey: { type: String, unique: true, sparse: true },
  },
  { timestamps: true },
);
conversationSchema.index({
  archived: 1,
  pinned: -1,
  lastMessageAt: -1,
  _id: -1,
});
module.exports = model("Conversation", conversationSchema);
