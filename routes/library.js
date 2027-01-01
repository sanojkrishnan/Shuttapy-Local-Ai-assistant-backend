const router = require("express").Router();
const handle = require("../controller/LibraryController");
const memory = require("../services/MemoryService");
const conversations = require("../services/LibraryService");
router
  .route("/conversations")
  .get(handle("list", conversations.list))
  .post(handle("create", conversations.create));
router
  .route("/conversations/:id")
  .get(handle(null, (_, id) => conversations.get(id)))
  .patch(handle("patch", (data, id) => conversations.patch(id, data)))
  .delete(handle(null, (_, id) => conversations.remove(id)));
router.get(
  "/conversations/:id/messages",
  handle("page", (page, id) => conversations.messages(id, page)),
);
router
  .route("/memories")
  .get(handle("page", memory.list))
  .post(handle("memory", memory.save));
router.patch("/memories/settings", handle("settings", memory.updateSettings));
router
  .route("/memories/:id")
  .patch(handle("change", memory.save))
  .delete(handle(null, (_, id) => memory.remove(id)));
router.delete("/messages/:id",handle(null,(_,id)=>conversations.removeMessage(id)));
router.get("/local-models",handle(null,require("../agent/models").installed));
module.exports = router;
