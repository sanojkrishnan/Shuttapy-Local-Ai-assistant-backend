const { Schema, model } = require("mongoose");
const messageSchema = new Schema({
  conversationId: {
    type: Schema.Types.ObjectId,
    ref: "Conversation",
    required: true,
  },
  deletedAnswerId:Schema.Types.ObjectId, versions:[{_id:false,content:String,sources:[Schema.Types.Mixed],model:String,researchMode:String}],
  hasAttachment: Boolean,
  researchMode: {
    type: String,
    enum: require("../config/agent").modes,
    default: "auto",
  },
  sources: [
    {
      _id: false,
      site: String,
      title: String,
      url: String,
      published: String,
      evidence: String,
    },
  ],
  role: { type: String, enum: ["user", "assistant", "system"], required: true },
  content: {
    type: String,
    default: "",
    required() {
      return this.status === "completed";
    },
  },
  model: { type: String, required: true },
  requestId: { type: String, required: true },
  status: {
    type: String,
    enum: ["completed", "generating", "failed", "cancelled"],
    default: "completed",
  },
  tokens: { input: Number, output: Number },
  durationMs: Number,
  createdAt: { type: Date, default: Date.now },
});
messageSchema.index({ conversationId: 1, _id: -1 });
// A retry replaces the assistant row for this turn.
messageSchema.index(
  { conversationId: 1, requestId: 1, role: 1 },
  { unique: true },
);
module.exports = model("Message", messageSchema);
