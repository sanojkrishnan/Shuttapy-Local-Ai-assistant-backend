const config = require("../config/config");
const settings = require("../config/agent");

// Known families are hints. /api/show reports actual native tool support.
const families = [
  {
    pattern: /^(shuttapy|qwen2\.5-coder)(:|$)/i,
    coding: "strong",
    reasoning: "general",
  },
];

async function getCapabilities(model, signal) {
  const family = families.find((item) => item.pattern.test(model));
  const profile = {
    model,
    contextWindow: config.CONTEXT_WINDOW,
    streaming: true,
    structuredOutput: true,
    coding: family?.coding || "unknown",
    reasoning: family?.reasoning || "unknown",
    local: settings.localEndpoint && !/(:cloud|-cloud)/i.test(model),
    nativeTools: false,
  };
  const response = await fetch(config.OLLAMA_URL + "/api/show", {
    redirect: "error",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
    signal,
  });
  if (response.ok) {
    const data = await response.json();
    profile.nativeTools = data.capabilities?.includes("tools") || false;
    if (data.remote_model || data.remote_host) profile.local = false;
    const modelLimit =
      data.model_info?.[
        data.model_info["general.architecture"] + ".context_length"
      ];
    if (modelLimit > 0)
      profile.contextWindow = Math.min(profile.contextWindow, modelLimit);
  } else throw Error("Could not inspect model capabilities");
  return profile;
}
async function installed(){
 if(!settings.localEndpoint)return [];
 const response=await fetch(config.OLLAMA_URL+"/api/tags",{redirect:"error",signal:AbortSignal.timeout(settings.toolMs)});
 if(!response.ok)throw new Error("Model listing failed");
 const {models}=await response.json();
 return models.filter(item=>!item.remote_model&&!/(:cloud|-cloud)/i.test(item.name)).map(item=>item.name);
}
module.exports={getCapabilities,installed};
