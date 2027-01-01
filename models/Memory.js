const { Schema, model } = require("mongoose");
const { categories, memoryLimit } = require("../config/chat");
const memorySchema = new Schema(
  {
    category: { type: String, enum: categories, required: true },
    content: {
      type: String,
      trim: true,
      maxlength: memoryLimit,
      required: true,
    },
    normalized: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
);
memorySchema.index({ enabled: 1, updatedAt: -1 });
exports.Memory = model("Memory", memorySchema);

exports.Settings = model(
  "MemorySettings",
  new Schema({ _id: String, enabled: { type: Boolean, default: true } }),
);
