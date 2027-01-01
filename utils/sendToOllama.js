const config = require("../config/config");
const { stream } = require("../config/chat");
const { AppError } = require("./errors");
const logger = require("./logger");

function parseFrame(line) {
  if (Buffer.byteLength(line) > stream.maxFrameBytes)
    throw new AppError("Ollama frame exceeded the size limit", 502);
  const frame = JSON.parse(line);
  if (frame?.error)
    throw new AppError("Ollama rejected the generation request", 502);
  const content = frame?.message?.content;
  if (
    typeof content !== "string" &&
    !(frame?.done === true && content === undefined)
  )
    throw new AppError("Invalid Ollama response frame", 502);
  return frame;
}

/** Network chunks may split a UTF-8 character or contain multiple JSON lines. */
async function* readFrames(body) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  for await (const bytes of body) {
    const lines = (pending + decoder.decode(bytes, { stream: true })).split(
      "\n",
    );
    pending = lines.pop();
    for (const line of lines) {
      if (line.trim()) yield parseFrame(line);
    }
    if (Buffer.byteLength(pending) > stream.maxFrameBytes)
      throw new AppError("Ollama frame exceeded the size limit", 502);
  }
  pending += decoder.decode();
  if (pending.trim()) yield parseFrame(pending);
}

/**
 * @param {Array<{role:string,content:string}>} messages Ordered, budgeted prompt.
 * @param {Function} onChunk Receives visible text as soon as it arrives.
 * @param {{signal?:AbortSignal,model?:string}} options Cancellation and model tag.
 * @returns {Promise<{reply:string,tokens:object}>} Completed answer and reported usage.
 * @throws {AppError} On timeout, transport failure or incomplete model output.
 */
async function sendToOllama(
  messages,
  onChunk,
  {
    signal,
    contextWindow = config.CONTEXT_WINDOW,
    model = config.OLLAMA_MODEL,
  } = {},
) {
  const timeout = new AbortController();
  const combined = signal
    ? AbortSignal.any([signal, timeout.signal])
    : timeout.signal;
  let timer;
  function setDeadline(milliseconds) {
    clearTimeout(timer);
    timer = setTimeout(() => timeout.abort(), milliseconds);
  }
  try {
    setDeadline(stream.firstOutputMs);
    const response = await fetch(config.OLLAMA_URL + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: combined,
      redirect: "error",
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        options: {
          num_ctx: contextWindow,
          num_predict: config.RESPONSE_TOKENS,
        },
      }),
    });
    if (!response.ok || !response.body)
      throw new AppError(
        "Ollama request failed (HTTP " + response.status + ")",
        502,
      );
    let reply = "";
    for await (const frame of readFrames(response.body)) {
      if (frame.message?.content) {
        reply += frame.message.content;
        onChunk?.(frame.message.content);
        setDeadline(stream.idleMs);
      }
      if (frame.done === true) {
        if (!reply.trim())
          throw new AppError("Ollama returned an empty response", 502);
        return {
          reply,
          tokens: { input: frame.prompt_eval_count, output: frame.eval_count },
        };
      }
    }
    throw new AppError("Ollama stopped before completing the answer", 502);
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (timeout.signal.aborted) throw new AppError("Ollama timed out", 502);
    if (error instanceof AppError) throw error;
    logger.error("Ollama stream failed: " + error.name);
    throw new AppError("Could not read the Ollama response", 502);
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}
module.exports = sendToOllama;
