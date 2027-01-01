// Application policy shared by validation, persistence and generation.
// Model-specific settings (context window, output budget) live in config.js.
module.exports = {
  defaultTitle: "New chat",
  titleLimit: 160,
  generatedTitleLength: 60,
  messageLimit: 100000,
  memoryLimit: 500,
  memoryCandidates: 100,
  selectedMemories: 5,
  memoryListLimit: 50,
  categories: ["preference", "personal", "project", "coding", "instruction"],
  context: {
    templateBytes: 16,
    safetyMargin: 32,
    supplementFraction: 0.25,
    excerptBytes: 96,
    summaryLines: 12,
  },
  stream: {
    firstOutputMs: 5 * 60 * 1000,
    idleMs: 2 * 60 * 1000,
    maxFrameBytes: 1024 * 1024,
  },
};
