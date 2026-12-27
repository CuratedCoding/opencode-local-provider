// @bun
// package.json
var package_default = {
  name: "@curatedcoding/opencode-local-provider",
  version: "0.3.1-curated.4",
  type: "module",
  license: "MIT",
  description: "OpenCode plugin that adds a 'local' provider with auto-detection for Ollama, LMStudio, llama.cpp, vLLM, Exo, llama-swap, oMLX, MLX-VLM, and other OpenAI-compatible servers, with optional per-server API keys",
  repository: {
    type: "git",
    url: "git+https://github.com/CuratedCoding/opencode-local-provider.git"
  },
  module: "./dist/index.js",
  main: "./dist/index.js",
  exports: {
    ".": "./dist/index.js",
    "./server": "./dist/index.js"
  },
  files: [
    "dist",
    "README.md"
  ],
  publishConfig: {
    access: "public"
  },
  keywords: [
    "opencode",
    "plugin",
    "llm",
    "ollama",
    "lmstudio",
    "llama.cpp",
    "vllm",
    "exo",
    "omlx",
    "mlx-vlm",
    "local"
  ],
  scripts: {
    "build:release": "bun build src/index.ts --outdir=dist --target=bun --format=esm --packages=external",
    test: "bun test ./tests",
    "test:providers": "bun ./tests/providers.ts",
    typecheck: "bun tsc --noEmit",
    prepublishOnly: "bun run build:release"
  },
  devDependencies: {
    "@opencode/plugin": "2.0.27",
    "@types/bun": "latest"
  },
  peerDependencies: {
    typescript: "5.9.3"
  },
  dependencies: {
    "@opencode-ai/plugin": "1.18.31",
    "@opencode-ai/sdk": "1.18.31",
    zod: "4.4.3"
  }
};

// src/constants.ts
var LOCAL_PROVIDER_ID = "local";
var LOCAL_PROVIDER_NAME = "Local LLM Provider";
var LOCAL_PLUGIN_ID = "opencode-local-provider";
var LOCAL_PLUGIN_SERVICE = "opencode-local-provider";
var OPENAI_COMPATIBLE_NPM = "@ai-sdk/openai-compatible";
var LEGACY_TARGET_ID = "default";
var DEFAULT_CONTEXT = 32768;
var MAX_OUTPUT = 32000;
var LOCAL_TARGETS_INTEGRATION_ID = "local-targets";
var LOCAL_TARGETS_INTEGRATION_NAME = "Local LLM Servers";
var LOCAL_PROVIDER_INTEGRATION_ID = "local-provider";
var V2_OPENAI_COMPATIBLE_PACKAGE = "@opencode/ai/providers/openai-compatible";

// src/config.ts
import { createOpencodeClient } from "@opencode-ai/sdk/v2/client";

// src/providers/exo.ts
import { z } from "zod";

// src/reasoning.ts
function effortVariants(levels) {
  if (!Array.isArray(levels))
    return;
  const names = levels.filter((level) => typeof level === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(level));
  if (levels.length > 0 && names.length === 0)
    return;
  return [...new Set(names)].filter((level) => level !== "default").map((effort) => ({ id: effort, effort }));
}
function thinkingToggle(id) {
  return { id, body: { enable_thinking: id === "on" } };
}

// src/providers/exo.ts
var ModelCardSchema = z.object({
  contextLength: z.number().optional(),
  capabilities: z.array(z.string()).optional(),
  vision: z.unknown().optional()
});
var StateInstanceSchema = z.object({
  MlxRingInstance: z.object({
    shardAssignments: z.object({
      modelId: z.string().optional(),
      nodeToRunner: z.record(z.string(), z.string()).optional(),
      runnerToShard: z.record(z.string(), z.object({
        PipelineShardMetadata: z.object({
          modelCard: ModelCardSchema.optional()
        }).optional()
      })).optional()
    }).optional()
  }).optional()
});
var ExoStateSchema = z.object({
  instances: z.record(z.string(), StateInstanceSchema),
  runners: z.record(z.string(), z.object({
    RunnerReady: z.unknown().optional()
  }))
});
var ExoStateSignalSchema = z.object({
  instances: z.record(z.string(), z.unknown()),
  runners: z.record(z.string(), z.unknown()),
  topology: z.object({
    nodes: z.array(z.string()),
    connections: z.record(z.string(), z.unknown())
  })
});
var ModelsResponseSchema = z.object({
  data: z.array(z.object({ owned_by: z.string().optional() })).optional()
});
function isReady(runner) {
  return runner !== undefined && typeof runner.RunnerReady === "object" && runner.RunnerReady !== null;
}
function reportsVision(modelCard) {
  if (modelCard?.capabilities?.includes("vision") === true)
    return true;
  if (modelCard?.vision === true)
    return true;
  return modelCard !== undefined && typeof modelCard.vision === "object" && modelCard.vision !== null;
}
async function hasExoStateSignal(url, headers) {
  try {
    const res = await fetch(url + "/state", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    return ExoStateSignalSchema.safeParse(await res.json()).success;
  } catch {
    return false;
  }
}
async function detect(url, headers) {
  try {
    const res = await fetch(url + "/v1/models", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    const parsed = ModelsResponseSchema.safeParse(await res.json());
    if (!parsed.success)
      return false;
    const data = parsed.data.data;
    if (!data)
      return false;
    if (data.length === 0)
      return hasExoStateSignal(url, headers);
    return data.every((item) => item.owned_by === "exo");
  } catch {
    return false;
  }
}
async function probe(url, headers) {
  const res = await fetch(url + "/state", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`Exo probe failed: ${res.status}`);
  let body;
  try {
    body = ExoStateSchema.parse(await res.json());
  } catch {
    throw new Error("Exo probe failed: invalid response");
  }
  return Object.values(body.instances).flatMap((entry) => {
    const instance = entry.MlxRingInstance;
    const assignments = instance?.shardAssignments;
    const modelId = assignments?.modelId;
    if (!modelId)
      return [];
    const runnerId = Object.values(assignments.nodeToRunner ?? {})[0];
    if (!runnerId || !isReady(body.runners[runnerId]))
      return [];
    const modelCard = assignments.runnerToShard?.[runnerId]?.PipelineShardMetadata?.modelCard;
    return [
      {
        id: modelId,
        context: modelCard?.contextLength ?? 0,
        toolcall: modelCard?.capabilities?.includes("tools") ?? false,
        vision: reportsVision(modelCard),
        ...modelCard?.capabilities?.includes("thinking_toggle") ? { reasoningVariants: [thinkingToggle("off"), thinkingToggle("on")] } : {}
      }
    ];
  });
}
var exo = {
  detect,
  probe
};
var exo_default = exo;

// src/providers/llamacpp.ts
import { z as z2 } from "zod";
var PropsSchema = z2.object({
  default_generation_settings: z2.object({ n_ctx: z2.number().optional() }).optional(),
  modalities: z2.object({ vision: z2.boolean().optional() }).nullish(),
  chat_template_caps: z2.object({
    supports_tools: z2.boolean().optional(),
    reasoning_effort_levels: z2.unknown().optional(),
    reasoning_effort_options: z2.unknown().optional(),
    reasoning_effort_rejected: z2.unknown().optional()
  }).nullish()
});
var SlotsSchema = z2.array(z2.object({ n_ctx: z2.number().optional() }));
var ModelsResponseSchema2 = z2.object({
  data: z2.array(z2.object({
    id: z2.string(),
    meta: z2.record(z2.string(), z2.unknown()).nullable().optional()
  })).optional()
});
async function runtimeInfo(url, headers) {
  const info = {};
  try {
    const propsRes = await fetch(url + "/props", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (propsRes.ok) {
      const parsed = PropsSchema.parse(await propsRes.json());
      info.vision = parsed.modalities?.vision;
      info.toolcall = parsed.chat_template_caps?.supports_tools;
      const variants = effortVariants(parsed.chat_template_caps?.reasoning_effort_options) ?? effortVariants(parsed.chat_template_caps?.reasoning_effort_levels);
      if (variants !== undefined) {
        const rejected = parsed.chat_template_caps?.reasoning_effort_rejected;
        info.reasoningVariants = variants.filter(({ effort }) => !Array.isArray(rejected) || !rejected.includes(effort));
      }
      if (parsed.default_generation_settings?.n_ctx) {
        info.context = parsed.default_generation_settings.n_ctx;
        return info;
      }
    }
  } catch {}
  const context = await slotsContext(url, headers);
  return context ? { ...info, context } : info;
}
async function slotsContext(url, headers) {
  try {
    const slotsRes = await fetch(url + "/slots", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (slotsRes.ok) {
      const parsed = SlotsSchema.parse(await slotsRes.json());
      const loaded = parsed.find((slot) => slot.n_ctx && slot.n_ctx > 0)?.n_ctx;
      if (loaded)
        return loaded;
    }
  } catch {}
  return null;
}
async function detect2(url, headers) {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    return res.headers.get("Server")?.toLowerCase() === "llama.cpp";
  } catch {
    return false;
  }
}
async function probe2(url, headers) {
  const running = await runtimeInfo(url, headers);
  const res = await fetch(url + "/v1/models", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`llama.cpp probe failed: ${res.status}`);
  const body = ModelsResponseSchema2.parse(await res.json());
  return (body.data ?? []).map((item) => ({
    id: item.id,
    context: Number(running.context ?? item.meta?.n_ctx ?? item.meta?.n_ctx_train ?? 0),
    toolcall: running.toolcall ?? false,
    vision: running.vision ?? false,
    ...running.reasoningVariants !== undefined ? { reasoningVariants: running.reasoningVariants } : {}
  }));
}
var llamacpp = {
  detect: detect2,
  probe: probe2
};
var llamacpp_default = llamacpp;

// src/providers/llamaswap.ts
import { z as z4 } from "zod";

// src/providers/openai.ts
import { z as z3 } from "zod";
var ModelItemSchema = z3.object({
  id: z3.string(),
  owned_by: z3.unknown().optional(),
  name: z3.unknown().optional(),
  context_length: z3.unknown().optional(),
  context_window: z3.unknown().optional(),
  max_context_length: z3.unknown().optional(),
  max_model_len: z3.unknown().optional(),
  type: z3.unknown().optional(),
  model_type: z3.unknown().optional(),
  capabilities: z3.unknown().optional(),
  supported_parameters: z3.unknown().optional(),
  reasoning: z3.unknown().optional(),
  reasoning_options: z3.unknown().optional(),
  architecture: z3.unknown().optional(),
  meta: z3.unknown().optional()
});
var ModelsResponseSchema3 = z3.object({
  data: z3.array(ModelItemSchema)
});
function number(value) {
  return typeof value === "number" && value > 0 ? value : undefined;
}
function field(value, key) {
  return value && typeof value === "object" ? value[key] : undefined;
}
function strings(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
function capabilityList(value) {
  if (Array.isArray(value))
    return strings(value);
  if (value && typeof value === "object") {
    return Object.entries(value).filter(([, enabled]) => enabled === true).map(([key]) => key);
  }
  return [];
}
var TOOL_CAPABILITIES = new Set(["tools", "tool_use", "function_calling"]);
function mergeEvidence(current, next) {
  if (next === true)
    return true;
  if (next === false)
    return current === true ? true : false;
  return current;
}
function capabilityEvidence(item) {
  const evidence = {};
  const capabilities = item.capabilities;
  if (Array.isArray(capabilities)) {
    const names = strings(capabilities);
    evidence.toolcall = names.some((name) => TOOL_CAPABILITIES.has(name));
    evidence.vision = names.includes("vision");
  } else if (capabilities && typeof capabilities === "object") {
    const map = capabilities;
    const values = [...TOOL_CAPABILITIES].filter((key) => key in map).map((key) => map[key]);
    if (values.some((value) => value === true))
      evidence.toolcall = true;
    else if (values.some((value) => value === false))
      evidence.toolcall = false;
    if (typeof map.vision === "boolean")
      evidence.vision = map.vision;
  }
  if (Array.isArray(item.supported_parameters)) {
    evidence.toolcall = mergeEvidence(evidence.toolcall, strings(item.supported_parameters).includes("tools"));
  }
  const input = field(item.architecture, "input_modalities");
  if (Array.isArray(input)) {
    evidence.vision = mergeEvidence(evidence.vision, strings(input).includes("image"));
  }
  return evidence;
}
function modelFromListing(item) {
  const capabilities = capabilityList(item.capabilities);
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const evidence = capabilityEvidence(item);
  const reasoningVariants = listingReasoningVariants(item);
  return {
    id: item.id,
    ...name && name !== item.id ? { name } : {},
    context: number(item.context_length) ?? number(item.context_window) ?? number(item.max_context_length) ?? number(item.max_model_len) ?? number(field(item.meta, "n_ctx")) ?? number(field(item.meta, "n_ctx_train")) ?? 0,
    toolcall: evidence.toolcall ?? capabilities.some((item) => ["tools", "tool_use", "function_calling"].includes(item)),
    vision: evidence.vision ?? false,
    ...reasoningVariants !== undefined ? { reasoningVariants } : {}
  };
}
function listingReasoningVariants(item) {
  const capability = field(item.capabilities, "reasoning");
  const proxy = field(field(item.meta, "llamaswap"), "reasoning");
  const options = Array.isArray(item.reasoning_options) ? item.reasoning_options.find((option) => field(option, "type") === "effort") : item.reasoning_options;
  if ([capability, proxy, item.reasoning].some((entry) => entry === false || field(entry, "supported") === false)) {
    return [];
  }
  const variants = effortVariants(field(item.capabilities, "reasoning_efforts")) ?? effortVariants(field(capability, "efforts")) ?? effortVariants(field(proxy, "efforts")) ?? effortVariants(field(item.reasoning, "supported_efforts")) ?? (field(options, "type") === "effort" ? effortVariants(field(options, "values")) : undefined);
  return field(item.reasoning, "mandatory") === true ? variants?.filter(({ effort }) => effort !== "none" && effort !== "off") : variants;
}
var NONCHAT_TYPES = new Set([
  "embedding",
  "embeddings",
  "reranker",
  "rerank",
  "speech",
  "tts",
  "transcription",
  "audio",
  "image",
  "image-generation"
]);
var EMBEDDING_TYPES = new Set(["embedding", "embeddings"]);
var NONCHAT_CAPABILITIES = new Set([
  "reranker",
  "rerank",
  "embedding",
  "embeddings",
  "text_to_speech",
  "speech",
  "transcription"
]);
var CHAT_CAPABILITIES = new Set(["chat", "completion"]);
function reportedType(item) {
  for (const value of [item.type, item.model_type]) {
    if (typeof value === "string" && value.trim())
      return value.trim().toLowerCase();
  }
  return;
}
function reportedNonChatType(item) {
  const type = reportedType(item);
  return type !== undefined && NONCHAT_TYPES.has(type);
}
function textModalities(item) {
  const input = strings(field(item.architecture, "input_modalities"));
  const output = strings(field(item.architecture, "output_modalities"));
  return (!input.length || input.includes("text")) && (!output.length || output.includes("text"));
}
function isChatModel(item) {
  if (!textModalities(item))
    return false;
  const capabilities = capabilityList(item.capabilities);
  const positiveChat = capabilities.some((name) => CHAT_CAPABILITIES.has(name));
  const type = reportedType(item);
  if (type !== undefined && EMBEDDING_TYPES.has(type))
    return false;
  const embedding = capabilities.some((name) => name === "embedding" || name === "embeddings");
  if (embedding && !positiveChat)
    return false;
  if (positiveChat)
    return true;
  if (reportedNonChatType(item))
    return false;
  return !capabilities.some((name) => NONCHAT_CAPABILITIES.has(name));
}
async function listModels(url, headers) {
  const res = await fetch(url + "/v1/models", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`OpenAI-compatible probe failed: ${res.status}`);
  return ModelsResponseSchema3.parse(await res.json()).data;
}
async function detect3(url, headers) {
  try {
    await listModels(url, headers);
    return true;
  } catch {
    return false;
  }
}
async function probe3(url, headers) {
  return (await listModels(url, headers)).filter(isChatModel).map(modelFromListing);
}
var openai = {
  detect: detect3,
  probe: probe3
};
var openai_default = openai;

// src/providers/llamaswap.ts
var RunningResponseSchema = z4.object({
  running: z4.array(z4.object({
    model: z4.string(),
    state: z4.string().optional()
  }))
});
function errorMessage(e) {
  return e instanceof Error ? e.message : String(e);
}
async function runningModels(url, headers) {
  const res = await fetch(url + "/running", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`llama-swap running status failed: ${res.status}`);
  let body;
  try {
    body = RunningResponseSchema.parse(await res.json());
  } catch {
    throw new Error("llama-swap running status failed: invalid response");
  }
  return new Set(body.running.filter((item) => !item.state || item.state === "ready").map((item) => item.model));
}
async function detect4(url, headers) {
  try {
    const data = await listModels(url, headers);
    return data.some((item) => item.owned_by === "llama-swap");
  } catch {
    return false;
  }
}
function withEvidence(model, evidence) {
  return evidence.toolcall !== undefined || evidence.vision !== undefined ? { ...model, reported: evidence } : model;
}
async function probe4(url, headers, target) {
  const listed = (await listModels(url, headers)).filter(isChatModel);
  let loadedModels;
  try {
    loadedModels = await runningModels(url, headers);
  } catch (e) {
    if (!target?.includeUnloaded) {
      throw new Error(`llama-swap running status unavailable: ${errorMessage(e)}`);
    }
  }
  const models = target?.includeUnloaded ? listed : listed.filter((item) => loadedModels?.has(item.id));
  return Promise.all(models.map(async (item) => {
    const evidence = capabilityEvidence(item);
    const model = withEvidence(modelFromListing(item), evidence);
    if (!loadedModels?.has(item.id))
      return model;
    const running = await runtimeInfo(`${url}/upstream/${item.id}`, headers);
    const context = running.context && running.context > 0 ? running.context : undefined;
    if (!context && running.toolcall === undefined && running.vision === undefined && running.reasoningVariants === undefined) {
      return model;
    }
    const reported = {
      ...evidence,
      ...running.toolcall !== undefined ? { toolcall: running.toolcall } : {},
      ...running.vision !== undefined ? { vision: running.vision } : {}
    };
    return {
      ...model,
      context: context ?? model.context,
      toolcall: running.toolcall ?? model.toolcall,
      vision: running.vision ?? model.vision,
      ...model.reasoningVariants === undefined && running.reasoningVariants !== undefined ? { reasoningVariants: running.reasoningVariants } : {},
      live: true,
      ...context === undefined ? { liveContext: false } : {},
      ...reported.toolcall !== undefined || reported.vision !== undefined ? { reported } : {}
    };
  }));
}
var llamaswap = {
  detect: detect4,
  probe: probe4
};
var llamaswap_default = llamaswap;

// src/providers/lmstudio.ts
import { z as z5 } from "zod";

// src/providers/shared.ts
function warnProvider(message) {
  console.warn(`[${LOCAL_PLUGIN_SERVICE}] ${message}`);
}

// src/providers/lmstudio.ts
var GreetingResponseSchema = z5.object({
  lmstudio: z5.boolean().optional()
});
var ModelItemSchema2 = z5.object({
  id: z5.string().min(1),
  type: z5.string().min(1),
  state: z5.string().min(1),
  loaded_context_length: z5.number().optional(),
  max_context_length: z5.number().optional(),
  capabilities: z5.array(z5.string()).optional()
});
var ModelsResponseSchema4 = z5.object({
  data: z5.array(z5.unknown())
});
var NativeModelsSchema = z5.object({ models: z5.array(z5.unknown()) });
var NativeModelSchema = z5.object({
  key: z5.string().min(1),
  type: z5.string(),
  loaded_instances: z5.array(z5.unknown()).optional(),
  variants: z5.array(z5.unknown()).optional(),
  selected_variant: z5.unknown().optional(),
  capabilities: z5.unknown().optional()
});
var NativeCapabilitiesSchema = z5.object({
  reasoning: z5.object({ allowed_options: z5.unknown().optional() }).nullish()
});
var NativeInstanceSchema = z5.object({ id: z5.string().min(1) });
async function reasoningCatalog(url, headers) {
  const result = new Map;
  try {
    const res = await fetch(url + "/api/v1/models", { headers, signal: AbortSignal.timeout(1000) });
    if (!res.ok)
      return result;
    const listing = NativeModelsSchema.safeParse(await res.json());
    if (!listing.success)
      return result;
    for (const raw of listing.data.models) {
      const parsed = NativeModelSchema.safeParse(raw);
      if (!parsed.success || !["llm", "vlm"].includes(parsed.data.type))
        continue;
      const model = parsed.data;
      const capabilities = NativeCapabilitiesSchema.safeParse(model.capabilities);
      const variants = effortVariants(capabilities.success ? capabilities.data.reasoning?.allowed_options : undefined)?.map((variant) => variant.id === "off" ? { id: variant.id, effort: "none" } : variant);
      const ids = new Set([model.key]);
      for (const instance of model.loaded_instances ?? []) {
        const loaded = NativeInstanceSchema.safeParse(instance);
        if (loaded.success)
          ids.add(loaded.data.id);
      }
      for (const variant of [...model.variants ?? [], model.selected_variant]) {
        if (typeof variant === "string" && variant)
          ids.add(variant);
      }
      for (const id of ids)
        result.set(id, result.has(id) ? undefined : variants);
    }
  } catch {}
  return result;
}
function positive(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
async function detect5(url, headers) {
  try {
    const res = await fetch(url + "/lmstudio-greeting", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    const parsed = GreetingResponseSchema.safeParse(await res.json());
    if (!parsed.success)
      return false;
    return parsed.data.lmstudio === true;
  } catch {
    return false;
  }
}
async function probe5(url, headers, target) {
  const [res, reasoning] = await Promise.all([
    fetch(url + "/api/v0/models", { headers, signal: AbortSignal.timeout(1000) }),
    reasoningCatalog(url, headers)
  ]);
  if (!res.ok)
    throw new Error(`LM Studio probe failed: ${res.status}`);
  let body;
  try {
    body = ModelsResponseSchema4.parse(await res.json());
  } catch {
    throw new Error("LM Studio probe failed: invalid response");
  }
  const records = [];
  let invalid = 0;
  for (const raw of body.data) {
    const parsed = ModelItemSchema2.safeParse(raw);
    if (parsed.success)
      records.push(parsed.data);
    else
      invalid += 1;
  }
  if (!records.length && invalid)
    throw new Error("LM Studio probe failed: invalid response");
  if (invalid) {
    warnProvider(`LM Studio listing skipped ${invalid} invalid model record${invalid === 1 ? "" : "s"}`);
  }
  const loadedOnly = target?.includeUnloaded !== true;
  return records.filter((item) => item.type === "llm" || item.type === "vlm").filter((item) => !loadedOnly || item.state === "loaded").map((item) => {
    const reasoningVariants = reasoning.get(item.id);
    return {
      id: item.id,
      context: positive(item.loaded_context_length) ?? positive(item.max_context_length) ?? 0,
      toolcall: item.capabilities?.includes("tool_use") ?? false,
      vision: item.type === "vlm",
      ...reasoningVariants !== undefined ? { reasoningVariants } : {}
    };
  });
}
var lmstudio = {
  detect: detect5,
  probe: probe5
};
var lmstudio_default = lmstudio;

// src/providers/mlxvlm.ts
import { z as z6 } from "zod";
var HealthSchema = z6.object({
  status: z6.string().optional(),
  loaded_model: z6.string().nullable().optional(),
  loaded_context_size: z6.number().nullable().optional(),
  loaded_tool_parser: z6.string().nullable().optional()
});
var ModelsSchema = z6.object({ data: z6.array(z6.unknown()) });
var ModelSchema = z6.object({
  id: z6.string(),
  loaded: z6.boolean().optional(),
  reasoning_efforts: z6.unknown().optional()
});
async function reasoningForModel(url, id, headers) {
  try {
    const res = await fetch(url + "/v1/models", { headers, signal: AbortSignal.timeout(1000) });
    if (!res.ok)
      return;
    const listing = ModelsSchema.safeParse(await res.json());
    if (!listing.success)
      return;
    const matches = listing.data.data.flatMap((raw) => {
      const item = ModelSchema.safeParse(raw);
      return item.success && item.data.id === id && item.data.loaded === true ? [item.data] : [];
    });
    if (matches.length === 1)
      return effortVariants(matches[0]?.reasoning_efforts);
  } catch {}
  return;
}
async function runtimeHealth(url, headers, timeout = 1000) {
  const res = await fetch(url + "/health", {
    headers,
    signal: AbortSignal.timeout(timeout)
  });
  if (!res.ok) {
    return null;
  }
  return HealthSchema.parse(await res.json());
}
async function detect6(url, headers) {
  try {
    const res = await fetch(url + "/health", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok) {
      return false;
    }
    return res.headers.get("Server")?.toLowerCase().includes("mlx_vlm") ?? false;
  } catch {
    return false;
  }
}
async function probe6(url, headers) {
  const health = await runtimeHealth(url, headers);
  if (!health) {
    throw new Error("MLX-VLM probe failed: health endpoint unavailable");
  }
  const loadedModel = health.loaded_model ?? undefined;
  if (!loadedModel) {
    return [];
  }
  const reasoningVariants = await reasoningForModel(url, loadedModel, headers);
  return [
    {
      id: loadedModel,
      context: health.loaded_context_size ?? 0,
      toolcall: health.loaded_tool_parser !== undefined && health.loaded_tool_parser !== null,
      vision: true,
      ...reasoningVariants !== undefined ? { reasoningVariants } : {}
    }
  ];
}
var mlxvlm = {
  detect: detect6,
  probe: probe6
};
var mlxvlm_default = mlxvlm;

// src/providers/ollama.ts
import { z as z7 } from "zod";
var PsResponseSchema = z7.object({
  models: z7.array(z7.unknown()).optional()
});
var PsModelSchema = z7.object({
  name: z7.string().min(1).optional(),
  model: z7.string().min(1).optional(),
  context_length: z7.number().optional()
});
var TagsResponseSchema = z7.object({
  models: z7.array(z7.unknown())
});
var TagModelSchema = z7.object({
  name: z7.string().min(1).optional(),
  model: z7.string().min(1).optional()
});
var ShowResponseSchema = z7.object({
  capabilities: z7.array(z7.string()).optional(),
  thinking: z7.unknown().optional()
});
function positive2(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
function identityOf(item) {
  const id = item.name ?? item.model;
  const query = item.model ?? item.name;
  return id && query ? { id, query } : undefined;
}
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    for (;; ) {
      const index = next;
      next += 1;
      if (index >= items.length)
        return;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
async function detect7(url, headers) {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    return await res.text() === "Ollama is running";
  } catch {
    return false;
  }
}
async function show(url, model, headers) {
  try {
    const res = await fetch(url + "/api/show", {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return;
    const parsed = ShowResponseSchema.safeParse(await res.json());
    return parsed.success ? parsed.data : undefined;
  } catch {
    return;
  }
}
function embeddingOnly(capabilities) {
  return capabilities?.includes("embedding") === true && capabilities.includes("completion") === false;
}
function thinkingVariants(info) {
  const thinking = info?.thinking;
  if (!thinking || typeof thinking !== "object" || !("values" in thinking) || !Array.isArray(thinking.values))
    return;
  const values = thinking.values;
  const named = effortVariants(values) ?? [];
  if (!named.length && !values.includes(true))
    return [];
  const result = values.includes(false) && !named.some(({ id }) => id === "none") ? [{ id: "none", effort: "none" }, ...named] : named;
  if (!named.length && values.includes(true))
    return [...result, { id: "on", effort: "medium" }];
  return result;
}
function toModel(id, context, extra) {
  if (embeddingOnly(extra?.capabilities))
    return;
  const reasoningVariants = thinkingVariants(extra);
  return {
    id,
    context,
    toolcall: extra?.capabilities?.includes("tools") ?? false,
    vision: extra?.capabilities?.includes("vision") ?? false,
    ...reasoningVariants !== undefined ? { reasoningVariants } : {}
  };
}
async function psContexts(url, headers) {
  const contexts = new Map;
  try {
    const res = await fetch(url + "/api/ps", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return contexts;
    const parsed = PsResponseSchema.safeParse(await res.json());
    if (!parsed.success)
      return contexts;
    for (const raw of parsed.data.models ?? []) {
      const item = PsModelSchema.safeParse(raw);
      if (!item.success)
        continue;
      const context = positive2(item.data.context_length);
      if (context === undefined)
        continue;
      if (item.data.name)
        contexts.set(item.data.name, context);
      if (item.data.model)
        contexts.set(item.data.model, context);
    }
  } catch {}
  return contexts;
}
async function inventory(url, headers) {
  const res = await fetch(url + "/api/tags", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`Ollama probe failed: ${res.status}`);
  let body;
  try {
    body = TagsResponseSchema.parse(await res.json());
  } catch {
    throw new Error("Ollama probe failed: invalid response");
  }
  const tags = [];
  let invalid = 0;
  for (const raw of body.models) {
    const parsed = TagModelSchema.safeParse(raw);
    const ref = parsed.success ? identityOf(parsed.data) : undefined;
    if (ref)
      tags.push(ref);
    else
      invalid += 1;
  }
  if (!tags.length && invalid)
    throw new Error("Ollama probe failed: invalid response");
  if (invalid) {
    warnProvider(`Ollama listing skipped ${invalid} invalid model record${invalid === 1 ? "" : "s"}`);
  }
  const loaded = await psContexts(url, headers);
  let failures = 0;
  const models = await mapLimit(tags, 4, async (tag) => {
    const extra = await show(url, tag.query, headers);
    if (extra === undefined)
      failures += 1;
    return toModel(tag.id, loaded.get(tag.id) ?? loaded.get(tag.query) ?? 0, extra);
  });
  if (failures) {
    warnProvider(`Ollama metadata unavailable for ${failures} model${failures === 1 ? "" : "s"}; capability flags may be unknown`);
  }
  return models.filter((model) => model !== undefined);
}
async function probe7(url, headers, target) {
  if (target?.includeUnloaded === true)
    return inventory(url, headers);
  const res = await fetch(url + "/api/ps", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`Ollama probe failed: ${res.status}`);
  let body;
  try {
    body = PsResponseSchema.parse(await res.json());
  } catch {
    throw new Error("Ollama probe failed: invalid response");
  }
  if (!body.models)
    throw new Error("Ollama probe failed: no models field");
  const loaded = [];
  let invalid = 0;
  for (const raw of body.models) {
    const parsed = PsModelSchema.safeParse(raw);
    const ref = parsed.success ? identityOf(parsed.data) : undefined;
    if (!ref) {
      invalid += 1;
      continue;
    }
    loaded.push({
      ref,
      context: positive2(parsed.success ? parsed.data.context_length : undefined) ?? 0
    });
  }
  if (!loaded.length && invalid)
    throw new Error("Ollama probe failed: invalid response");
  if (invalid) {
    warnProvider(`Ollama listing skipped ${invalid} invalid model record${invalid === 1 ? "" : "s"}`);
  }
  let failures = 0;
  const models = await Promise.all(loaded.map(async (item) => {
    const extra = await show(url, item.ref.query, headers);
    if (extra === undefined)
      failures += 1;
    return toModel(item.ref.id, item.context, extra);
  }));
  if (failures) {
    warnProvider(`Ollama metadata unavailable for ${failures} model${failures === 1 ? "" : "s"}; capability flags may be unknown`);
  }
  return models.filter((model) => model !== undefined);
}
var ollama = {
  detect: detect7,
  probe: probe7
};
var ollama_default = ollama;

// src/providers/omlx.ts
import { z as z8 } from "zod";
var HealthSchema2 = z8.object({
  status: z8.string().optional(),
  engine_pool: z8.object({
    model_count: z8.number().optional()
  }).optional()
});
var StatusResponseSchema = z8.object({
  models: z8.array(z8.unknown())
});
var ModelItemSchema3 = z8.object({
  id: z8.string().min(1),
  loaded: z8.boolean(),
  model_type: z8.string().min(1),
  max_context_window: z8.number().optional(),
  reasoning_levels: z8.unknown().optional()
});
function positive3(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
async function detect8(url, headers) {
  try {
    const res = await fetch(url + "/health", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    const parsed = HealthSchema2.safeParse(await res.json());
    return parsed.success && parsed.data.engine_pool !== undefined;
  } catch {
    return false;
  }
}
async function probe8(url, headers, target) {
  const res = await fetch(url + "/v1/models/status", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`oMLX probe failed: ${res.status}`);
  let body;
  try {
    body = StatusResponseSchema.parse(await res.json());
  } catch {
    throw new Error("oMLX probe failed: invalid response");
  }
  const records = [];
  let invalid = 0;
  for (const raw of body.models) {
    const parsed = ModelItemSchema3.safeParse(raw);
    if (parsed.success)
      records.push(parsed.data);
    else
      invalid += 1;
  }
  if (!records.length && invalid)
    throw new Error("oMLX probe failed: invalid response");
  if (invalid) {
    warnProvider(`oMLX listing skipped ${invalid} invalid model record${invalid === 1 ? "" : "s"}`);
  }
  const loadedOnly = target?.includeUnloaded !== true;
  return records.filter((model) => model.model_type === "llm" || model.model_type === "vlm").filter((model) => !loadedOnly || model.loaded === true).map((model) => {
    const efforts = effortVariants(model.reasoning_levels);
    const canDisable = efforts?.some(({ id }) => id === "off");
    const reasoningVariants = efforts?.map((variant) => {
      if (variant.id === "off" || variant.id === "on")
        return thinkingToggle(variant.id);
      return canDisable ? { ...variant, body: { enable_thinking: true } } : variant;
    });
    return {
      id: model.id,
      context: positive3(model.max_context_window) ?? 0,
      toolcall: true,
      vision: model.model_type === "vlm",
      ...reasoningVariants !== undefined ? { reasoningVariants } : {}
    };
  });
}
var omlx = {
  detect: detect8,
  probe: probe8
};
var omlx_default = omlx;

// src/providers/vllm.ts
var VLLM_OWNERS = new Set(["vllm", "vllm-frontend-rs"]);
async function detect9(url, headers, options) {
  try {
    const res = await fetch(url + "/v1/models", {
      headers,
      signal: AbortSignal.timeout(1000)
    });
    if (!res.ok)
      return false;
    const parsed = ModelsResponseSchema3.safeParse(await res.json());
    if (!parsed.success)
      return false;
    const data = parsed.data.data;
    if (!data.length)
      return options?.explicit === true;
    const owners = data.map((item) => item.owned_by).filter((owner) => owner != null && owner !== "");
    return owners.length > 0 && owners.every((owner) => typeof owner === "string" && VLLM_OWNERS.has(owner));
  } catch {
    return false;
  }
}
async function probe9(url, headers) {
  const res = await fetch(url + "/v1/models", {
    headers,
    signal: AbortSignal.timeout(1000)
  });
  if (!res.ok)
    throw new Error(`vLLM probe failed: ${res.status}`);
  let body;
  try {
    body = ModelsResponseSchema3.parse(await res.json());
  } catch {
    throw new Error("vLLM probe failed: invalid response");
  }
  return body.data.filter(isChatModel).map((item) => {
    const evidence = capabilityEvidence(item);
    const listed = modelFromListing(item);
    const context = typeof item.max_model_len === "number" && item.max_model_len > 0 ? item.max_model_len : listed.context;
    return {
      id: item.id,
      context,
      toolcall: evidence.toolcall ?? true,
      vision: evidence.vision ?? item.id.toLowerCase().includes("vl"),
      ...listed.reasoningVariants !== undefined ? { reasoningVariants: listed.reasoningVariants } : {}
    };
  });
}
var vllm = {
  detect: detect9,
  probe: probe9
};
var vllm_default = vllm;

// src/providers/index.ts
var supportedProviders = {
  ollama: ollama_default,
  lmstudio: lmstudio_default,
  llamacpp: llamacpp_default,
  vllm: vllm_default,
  exo: exo_default,
  llamaswap: llamaswap_default,
  omlx: omlx_default,
  mlxvlm: mlxvlm_default,
  openai: openai_default
};
var supportedProviderDefaultURLs = {
  ollama: "http://127.0.0.1:11434",
  lmstudio: "http://127.0.0.1:1234",
  llamacpp: "http://127.0.0.1:8080",
  vllm: "http://127.0.0.1:8000",
  exo: "http://127.0.0.1:52415",
  llamaswap: "http://127.0.0.1:8080",
  omlx: "http://127.0.0.1:8000",
  mlxvlm: "http://127.0.0.1:8080"
};
var supportedProviderKinds = Object.keys(supportedProviders);

// src/types.ts
var KINDS = ["ollama", "lmstudio", "llamacpp", "vllm", "exo", "llamaswap", "omlx", "mlxvlm", "openai"];

// src/url.ts
function trimURL(url) {
  return url.trim().replace(/\/+$/, "");
}
function baseURL(url) {
  const next = trimURL(url);
  if (!next)
    return "";
  return next.endsWith("/v1") ? next : `${next}/v1`;
}
function rootURL(url) {
  const next = trimURL(url);
  if (!next)
    return "";
  return next.endsWith("/v1") ? next.slice(0, -3) : next;
}
function authHeaders(apiKey) {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

// src/config.ts
function getV1OpencodeClientConfig(input) {
  return input._client?.getConfig?.() ?? {};
}
function createV2OpencodeClient(url, input) {
  const v1ClientConfig = getV1OpencodeClientConfig(input);
  return createOpencodeClient({
    baseUrl: url.toString(),
    fetch: v1ClientConfig.fetch,
    headers: v1ClientConfig.headers,
    throwOnError: true
  });
}
function parseTargetConfig(item) {
  if (typeof item === "string" && item)
    return { url: baseURL(item) };
  if (item && typeof item === "object") {
    const url = "url" in item ? item.url : undefined;
    const kind = "kind" in item ? item.kind : undefined;
    const apiKey = "apiKey" in item ? item.apiKey : undefined;
    const includeUnloaded = "includeUnloaded" in item ? item.includeUnloaded : undefined;
    if (typeof url === "string" && url) {
      return {
        url: baseURL(url),
        ...typeof kind === "string" && KINDS.includes(kind) ? { kind } : {},
        ...typeof apiKey === "string" && apiKey ? { apiKey } : {},
        ...includeUnloaded === true ? { includeUnloaded } : {}
      };
    }
  }
}
var defaults = Object.fromEntries(Object.entries(supportedProviderDefaultURLs).map(([id, url]) => [
  id,
  {
    url: baseURL(url),
    kind: id
  }
]));
function getConfiguredTargets(provider) {
  const raw = provider?.options?.targets;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const next = Object.fromEntries(Object.entries(raw).map(([id, item]) => {
      const val = parseTargetConfig(item);
      if (!val)
        return;
      return [id, val];
    }).filter((item) => Boolean(item)));
    if (Object.keys(next).length)
      return next;
  }
  const url = provider?.options?.baseURL;
  if (typeof url === "string" && url) {
    return {
      [LEGACY_TARGET_ID]: {
        url: baseURL(url)
      }
    };
  }
  return {};
}
function getProviderTargets(provider) {
  const configured = getConfiguredTargets(provider);
  if (provider?.options?.includeDefaults === false)
    return configured;
  if (getProviderApiKey(provider))
    return configured;
  const urls = new Set(Object.values(configured).map((item) => item.url));
  const builtin = Object.fromEntries(Object.entries(defaults).filter(([id, item]) => !configured[id] && !urls.has(item.url)));
  return {
    ...builtin,
    ...configured
  };
}
function getProviderApiKey(provider) {
  const val = provider?.options?.apiKey;
  return typeof val === "string" ? val : "";
}
function resolveEnv(value) {
  return value.replace(/\{env:([^}]+)\}/g, (_, name) => process.env[name] || "");
}
async function saveProviderTarget(server, input, id, target) {
  await createV2OpencodeClient(server, input).global.config.update({
    config: {
      provider: {
        [LOCAL_PROVIDER_ID]: {
          options: {
            targets: {
              [id]: {
                url: baseURL(target.url),
                ...target.kind ? { kind: target.kind } : {},
                ...target.apiKey ? { apiKey: target.apiKey } : {},
                includeUnloaded: target.includeUnloaded === true
              }
            }
          }
        }
      }
    }
  });
}

// src/cache.ts
import { randomUUID } from "crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { homedir } from "os";
import { dirname, join } from "path";
function cachePath() {
  return join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "opencode-local-provider", "models.json");
}
function finiteContext(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function isSeen(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;
  const item = value;
  let known = false;
  if ("context" in item) {
    if (!finiteContext(item.context))
      return false;
    known = true;
  }
  if ("toolcall" in item) {
    if (typeof item.toolcall !== "boolean")
      return false;
    known = true;
  }
  if ("vision" in item) {
    if (typeof item.vision !== "boolean")
      return false;
    known = true;
  }
  return known;
}
function isBucket(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
async function loadModelCache() {
  try {
    const data = JSON.parse(await readFile(cachePath(), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
async function saveModelCache(cache) {
  const file = cachePath();
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(temp, JSON.stringify(cache, null, 2) + `
`);
    await rename(temp, file);
  } catch {
    await unlink(temp).catch(() => {});
  }
}
function rememberModels(cache, url, models) {
  let changed = false;
  const rawBucket = cache[url];
  let bucket = isBucket(rawBucket) ? rawBucket : undefined;
  const next = models.map((model) => {
    const raw = bucket?.[model.id];
    const seen = isSeen(raw) ? raw : undefined;
    if (model.live) {
      const evidence = model.reported ?? {};
      const entry = {};
      const context = model.liveContext !== false && finiteContext(model.context) && model.context > 0 ? model.context : seen?.context;
      if (context !== undefined)
        entry.context = context;
      const toolcall = evidence.toolcall ?? seen?.toolcall;
      if (toolcall !== undefined)
        entry.toolcall = toolcall;
      const vision = evidence.vision ?? seen?.vision;
      if (vision !== undefined)
        entry.vision = vision;
      if (!isSeen(entry))
        return model;
      const same = seen !== undefined && seen.context === entry.context && seen.toolcall === entry.toolcall && seen.vision === entry.vision;
      if (!same || !bucket) {
        bucket = { ...bucket, [model.id]: entry };
        cache[url] = bucket;
        changed = true;
      }
      return {
        ...model,
        context: finiteContext(model.context) && model.context > 0 ? model.context : entry.context ?? model.context,
        toolcall: evidence.toolcall ?? entry.toolcall ?? model.toolcall,
        vision: evidence.vision ?? entry.vision ?? model.vision
      };
    }
    if (!seen)
      return model;
    return {
      ...model,
      context: finiteContext(model.context) && model.context > 0 ? model.context : seen.context ?? model.context,
      toolcall: model.reported?.toolcall ?? seen.toolcall ?? model.toolcall,
      vision: model.reported?.vision ?? seen.vision ?? model.vision
    };
  });
  return { models: next, changed };
}
function capabilityMemoryKey(target, url, apiKey) {
  return `${target}\x00${url}\x00${apiKey}`;
}
function capabilityMemoryCache(memory, key) {
  const existing = memory.get(key);
  if (existing)
    return existing;
  const created = {};
  memory.set(key, created);
  return created;
}
function pruneCapabilityMemory(memory, active) {
  for (const key of memory.keys()) {
    if (!active.has(key))
      memory.delete(key);
  }
}

// src/models.ts
function limits(input) {
  const context = input > 0 ? input : DEFAULT_CONTEXT;
  return {
    context,
    output: Math.min(MAX_OUTPUT, Math.floor(context / 4))
  };
}
function id(target, model) {
  return `${target}/${model}`;
}
function name(target, model) {
  return `${model.name ?? model.id} (${target})`;
}
function modalities(model) {
  return {
    input: ["text", ...model.vision ? ["image"] : []],
    output: ["text"]
  };
}
function configItem(target, url, model, prev = {}, apiKey) {
  const probed = modalities(model);
  const input = prev.modalities?.input ?? probed.input;
  return {
    name: name(target, model),
    temperature: true,
    ...model.toolcall ? { tool_call: true } : {},
    cost: {
      input: 0,
      output: 0,
      cache_read: 0,
      cache_write: 0
    },
    limit: limits(model.context),
    ...prev,
    id: prev.id ?? model.id,
    attachment: prev.attachment ?? input.includes("image"),
    modalities: {
      input,
      output: prev.modalities?.output ?? probed.output
    },
    options: {
      ...prev.options,
      target
    },
    headers: {
      ...prev.headers,
      ...authHeaders(apiKey)
    },
    provider: {
      npm: prev.provider?.npm ?? OPENAI_COMPATIBLE_NPM,
      api: baseURL(url)
    }
  };
}
function buildConfig(target, url, list, prev, apiKey) {
  return Object.fromEntries(list.map((model) => {
    const key = id(target, model.id);
    return [key, configItem(target, url, model, prev[key], apiKey)];
  }));
}
function buildModels(target, url, list, apiKey) {
  return list.map((model) => {
    const input = modalities(model).input;
    return {
      id: id(target, model.id),
      modelID: model.id,
      providerID: LOCAL_PROVIDER_ID,
      name: name(target, model),
      capabilities: { tools: model.toolcall, input, output: ["text"] },
      variants: (model.reasoningVariants ?? []).map(({ id, effort, body }) => ({
        id,
        ...effort !== undefined ? { settings: { reasoningEffort: effort } } : {},
        ...body !== undefined ? { body } : {}
      })),
      time: { released: 0 },
      cost: [],
      status: "active",
      enabled: true,
      limit: limits(model.context),
      settings: {
        baseURL: baseURL(url),
        ...apiKey ? { apiKey } : {}
      }
    };
  });
}

// src/probe.ts
async function detect10(url, apiKey, skip) {
  const root = rootURL(url);
  const headers = authHeaders(apiKey);
  for (const kind of supportedProviderKinds) {
    if (kind === skip)
      continue;
    if (await supportedProviders[kind].detect(root, headers))
      return kind;
  }
  return null;
}
async function notDetected(url, root, headers) {
  const status = await fetch(root + "/v1/models", {
    headers,
    signal: AbortSignal.timeout(1000)
  }).then((res) => res.status, () => {
    return;
  });
  if (status === 401 || status === 403) {
    return new Error(`${url} rejected the request (HTTP ${status}), check the target's API key`);
  }
  return new Error(`No supported local provider detected at: ${url}`);
}
async function probe10(url, kind, target = {}, options = {}) {
  const root = rootURL(url);
  const headers = authHeaders(target.apiKey);
  let detected;
  if (kind && !options.auto) {
    detected = await supportedProviders[kind].detect(root, headers, { explicit: true }) ? kind : null;
    if (!detected && kind !== "openai") {
      const found = await detect10(root, target.apiKey, kind);
      if (found)
        throw new Error(`Expected ${kind} at ${url} but detected ${found}`);
    }
  } else if (kind === "openai") {
    detected = await supportedProviders.openai.detect(root, headers) ? kind : null;
  } else {
    detected = await detect10(root, target.apiKey);
  }
  if (!detected)
    throw await notDetected(url, root, headers);
  if (kind && detected !== kind) {
    throw new Error(`Expected ${kind} at ${url} but detected ${detected}`);
  }
  return {
    kind: detected,
    models: await supportedProviders[detected].probe(root, headers, { url, ...target })
  };
}

// src/plugin.ts
function validID(value) {
  return /^[a-z0-9][a-z0-9-_]*$/.test(value);
}
function errorMessage2(e) {
  return e instanceof Error ? e.message : String(e);
}
async function probeModels(provider, capabilityMemory, onError) {
  const list = getProviderTargets(provider);
  const configured = getConfiguredTargets(provider);
  const sharedKey = getProviderApiKey(provider);
  const active = new Set(Object.entries(list).map(([id, item]) => capabilityMemoryKey(id, item.url, item.apiKey || (configured[id] ? sharedKey : ""))));
  pruneCapabilityMemory(capabilityMemory, active);
  if (!Object.keys(list).length)
    return {};
  const cache = await loadModelCache();
  let cacheChanged = false;
  const all = await Promise.all(Object.entries(list).map(async ([id, item]) => {
    try {
      const apiKey = item.apiKey || (configured[id] ? sharedKey : "");
      const found = await probe10(item.url, item.kind, { ...item, apiKey }, { auto: !configured[id] });
      let models = found.models;
      if (found.kind === "llamaswap") {
        if (apiKey) {
          const memoryKey = capabilityMemoryKey(id, item.url, apiKey);
          models = rememberModels(capabilityMemoryCache(capabilityMemory, memoryKey), item.url, found.models).models;
        } else {
          const remembered = rememberModels(cache, item.url, found.models);
          cacheChanged ||= remembered.changed;
          models = remembered.models;
        }
      }
      return buildConfig(id, item.url, models, provider?.models ?? {}, item.apiKey);
    } catch (e) {
      await onError?.(id, e);
      return {};
    }
  }));
  if (cacheChanged)
    await saveModelCache(cache);
  return Object.assign({}, ...all);
}
var LocalProviderPlugin = async (ctx) => {
  const log = (level, message) => ctx.client.app.log({
    body: {
      service: LOCAL_PLUGIN_SERVICE,
      level,
      message
    }
  });
  const capabilityMemory = new Map;
  await log("info", `Local Provider plugin loaded v${package_default.version}. Supported backends: ${supportedProviderKinds.join(", ")}`);
  return {
    config: async (cfg) => {
      const provider = cfg.provider?.[LOCAL_PROVIDER_ID] ?? {};
      const list = getConfiguredTargets(provider);
      const options = {
        ...provider.options,
        includeDefaults: provider.options?.includeDefaults ?? true,
        targets: list
      };
      delete options.baseURL;
      if (typeof options.apiKey === "string" && options.apiKey && options.includeDefaults !== false) {
        await log("warn", "A provider-wide apiKey is configured, so built-in default targets are skipped; add any default endpoint you use as an explicit target to include it.");
      }
      cfg.provider = { ...cfg.provider };
      cfg.provider[LOCAL_PROVIDER_ID] = {
        ...provider,
        name: provider.name ?? LOCAL_PROVIDER_NAME,
        npm: provider.npm ?? OPENAI_COMPATIBLE_NPM,
        options,
        models: await probeModels({
          options,
          models: provider.models
        }, capabilityMemory, async (target, e) => {
          if (!list[target])
            return;
          await log("warn", `Target "${target}" probe failed: ${errorMessage2(e)}`);
        })
      };
    },
    auth: {
      provider: LOCAL_PROVIDER_ID,
      methods: [
        {
          type: "oauth",
          label: "Add Custom Target",
          prompts: [
            {
              type: "text",
              key: "target",
              message: "Enter a target ID",
              placeholder: "studio",
              validate(value) {
                if (!value)
                  return "Target ID is required";
                if (!validID(value))
                  return "Use lowercase letters, numbers, - or _";
              }
            },
            {
              type: "text",
              key: "baseURL",
              message: "Enter the server URL",
              placeholder: "http://192.168.1.10:1234",
              validate(value) {
                if (!trimURL(value ?? ""))
                  return "URL is required";
              }
            },
            {
              type: "text",
              key: "apiKey",
              message: "Enter the server's API key, or {env:VAR} to read it from the environment. Leave empty if it has none",
              placeholder: "no key"
            },
            {
              type: "select",
              key: "models",
              message: "Which models should be listed?",
              options: [
                { label: "Loaded models only", value: "loaded" },
                { label: "All models the server offers", value: "all", hint: "llama-swap, LM Studio, Ollama or oMLX; nothing is loaded" }
              ]
            }
          ],
          async authorize(input = {}) {
            const id = input.target?.trim() ?? "";
            const url = trimURL(input.baseURL ?? "");
            const entered = input.apiKey?.trim() ?? "";
            const apiKey = entered.toLowerCase() === "none" ? "" : entered;
            const includeUnloaded = input.models === "all";
            let target;
            try {
              if (!validID(id))
                throw new Error("Target ID must use lowercase letters, numbers, - or _");
              if (!url)
                throw new Error("URL is required");
              const found = await probe10(url, undefined, { apiKey: resolveEnv(apiKey), includeUnloaded });
              target = { url, kind: found.kind, apiKey, includeUnloaded };
            } catch (e) {
              await log("error", `Add Custom Target failed: ${errorMessage2(e)}`);
              throw e;
            }
            return {
              url: "",
              method: "auto",
              instructions: `Found ${target.kind} at ${url}. Saving target "${id}".`,
              async callback() {
                try {
                  await saveProviderTarget(ctx.serverUrl, ctx.client, id, target);
                  return { type: "success", provider: LOCAL_PROVIDER_ID, key: "" };
                } catch (e) {
                  await log("error", `Saving target "${id}" failed: ${errorMessage2(e)}`);
                  return { type: "failed" };
                }
              }
            };
          }
        }
      ]
    }
  };
};

// src/v2.ts
var TARGET_METHOD_ID = "target";
var CACHE_KEY = "models";
var REFRESH_INTERVAL = 60000;
var INVENTORY_TTL = REFRESH_INTERVAL * 5;
var TARGET_ID_PATTERN = "^[a-z0-9][a-z0-9-_]*$";
function errorMessage3(e) {
  return e instanceof Error ? e.message : String(e);
}
function warn(message) {
  console.warn(`[${LOCAL_PLUGIN_SERVICE}] ${message}`);
}
function readMetadata(value) {
  if (!value || typeof value !== "object")
    return;
  const item = value;
  if (typeof item.target !== "string" || typeof item.url !== "string" || !item.url)
    return;
  return {
    target: item.target,
    url: item.url,
    ...typeof item.kind === "string" && KINDS.includes(item.kind) ? { kind: item.kind } : {},
    ...item.includeUnloaded === true ? { includeUnloaded: true } : {}
  };
}
function savedTarget(connectionID, meta, access) {
  return {
    connectionID,
    target: meta.target,
    url: meta.url,
    ...meta.kind ? { kind: meta.kind } : {},
    apiKey: access ?? "",
    includeUnloaded: meta.includeUnloaded === true
  };
}
function identityOf2(target, apiKey) {
  return {
    url: baseURL(target.url),
    kind: target.kind ?? "",
    includeUnloaded: target.includeUnloaded === true,
    key: apiKey
  };
}
function sameIdentity(left, right) {
  return left.url === right.url && left.kind === right.kind && left.includeUnloaded === right.includeUnloaded && left.key === right.key;
}
var LocalProviderPluginV2 = {
  id: LOCAL_PLUGIN_ID,
  async setup(ctx) {
    const inventory = new Map;
    const warned = new Map;
    const capabilityMemory = new Map;
    let knownConnections = new Map;
    let chosenTargets = new Map;
    function toTarget(saved) {
      return {
        url: saved.url,
        ...saved.kind ? { kind: saved.kind } : {},
        ...saved.apiKey ? { apiKey: saved.apiKey } : {},
        ...saved.includeUnloaded ? { includeUnloaded: true } : {}
      };
    }
    function resolutionFromChosen(chosen) {
      const resolved = {};
      const connectionIDs = {};
      const blocked = new Map;
      for (const [target, item] of chosen) {
        connectionIDs[target] = item.saved.connectionID;
        if (item.resolved)
          resolved[target] = toTarget(item.saved);
        else
          blocked.set(target, item.saved);
      }
      return { resolved, connectionIDs, blocked };
    }
    function unavailableResolution(chosen) {
      const connectionIDs = {};
      const blocked = new Map;
      for (const [target, item] of chosen) {
        connectionIDs[target] = item.saved.connectionID;
        blocked.set(target, item.saved);
      }
      return { resolved: {}, connectionIDs, blocked };
    }
    async function resolveSavedTargets() {
      const integration = await ctx.integration.get({ integrationID: LOCAL_TARGETS_INTEGRATION_ID }).then((result) => result.data, () => {
        return;
      });
      const connections = Array.isArray(integration?.connections) ? integration.connections : undefined;
      if (!connections)
        return unavailableResolution(chosenTargets);
      const credentials = connections.filter((connection) => connection.type === "credential");
      const outcomes = await Promise.all(credentials.map(async (connection) => {
        const connectionID = String(connection.id);
        try {
          const value = await ctx.integration.connection.resolve(connection);
          if (value?.type === "oauth") {
            const meta = readMetadata(value.metadata);
            if (meta)
              return { connectionID, saved: savedTarget(connectionID, meta, value.access) };
          }
        } catch {}
        return { connectionID, saved: undefined };
      }));
      const known = new Map;
      const chosen = new Map;
      for (const outcome of outcomes) {
        const saved = outcome.saved ?? knownConnections.get(outcome.connectionID);
        if (!saved)
          continue;
        known.set(outcome.connectionID, saved);
        if (chosen.has(saved.target))
          continue;
        chosen.set(saved.target, { saved, resolved: Boolean(outcome.saved) });
      }
      knownConnections = known;
      chosenTargets = chosen;
      return resolutionFromChosen(chosen);
    }
    function isExpired(entry, now) {
      return now - entry.lastSuccess > INVENTORY_TTL;
    }
    function warnOnce(entry, reason, message) {
      if (entry.source === "default")
        return;
      const current = warned.get(entry.id);
      if (current === reason)
        return;
      if (reason === "failed" && current === "expired")
        return;
      warned.set(entry.id, reason);
      warn(message);
    }
    function expire(entry) {
      inventory.delete(entry.id);
      warnOnce(entry, "expired", `Target "${entry.id}" has not responded for ${INVENTORY_TTL / 60000} minutes; its models were removed`);
    }
    const cacheWarnings = new Set;
    function warnCache(reason, message) {
      if (cacheWarnings.has(reason))
        return;
      cacheWarnings.add(reason);
      warn(message);
    }
    async function readCapabilityCache() {
      let value;
      try {
        value = await ctx.storage.get(CACHE_KEY);
      } catch (e) {
        warnCache("read", `Capability cache read failed (${errorMessage3(e)}); continuing without it`);
        return {};
      }
      if (value === undefined || value === null)
        return {};
      if (typeof value !== "object" || Array.isArray(value)) {
        warnCache("shape", "Capability cache has an invalid shape; ignoring it");
        return {};
      }
      return value;
    }
    async function writeCapabilityCache(cache) {
      try {
        await ctx.storage.set(CACHE_KEY, cache);
      } catch (e) {
        warnCache("write", `Capability cache write failed (${errorMessage3(e)}); models were still discovered`);
      }
    }
    async function probeAll() {
      const saved = await resolveSavedTargets();
      const sharedKey = getProviderApiKey({ options: ctx.options });
      const merged = { ...saved.resolved };
      for (const [id, target] of saved.blocked)
        merged[id] = toTarget(target);
      const options = { ...ctx.options, targets: { ...ctx.options.targets, ...merged } };
      const configured = getConfiguredTargets({ options: ctx.options });
      const list = getProviderTargets({ options });
      const plan = Object.entries(list).map(([id, item]) => {
        const blocked = saved.blocked.get(id);
        if (blocked) {
          return { id, target: toTarget(blocked), source: "saved", probe: false, connectionID: blocked.connectionID };
        }
        return {
          id,
          target: item,
          source: saved.resolved[id] ? "saved" : configured[id] ? "configured" : "default",
          probe: true,
          ...saved.connectionIDs[id] ? { connectionID: saved.connectionIDs[id] } : {}
        };
      });
      const cache = await readCapabilityCache();
      const results = await Promise.all(plan.map(async (entry) => {
        const previous = inventory.get(entry.id);
        const apiKey = resolveEnv(entry.target.apiKey || (entry.source === "default" ? "" : sharedKey));
        const identity = identityOf2(entry.target, apiKey);
        if (!entry.probe) {
          if (!previous) {
            warnOnce(entry, "credential", `Saved target "${entry.id}" is unavailable; no models are known yet`);
            return { models: [], cacheChanged: false };
          }
          if (previous.connectionID !== entry.connectionID || !sameIdentity(previous.identity, identity)) {
            inventory.delete(entry.id);
            warned.delete(entry.id);
            warnOnce(entry, "credential", `Saved target "${entry.id}" is unavailable; its models are not reused`);
            return { models: [], cacheChanged: false };
          }
          if (isExpired(previous, Date.now())) {
            expire(entry);
            return { models: [], cacheChanged: false };
          }
          warnOnce(entry, "credential", `Saved target "${entry.id}" is unavailable; keeping its last known models for up to ${INVENTORY_TTL / 60000} minutes`);
          return { models: previous.models, cacheChanged: false };
        }
        if (previous && (!sameIdentity(previous.identity, identity) || previous.connectionID !== entry.connectionID)) {
          inventory.delete(entry.id);
          warned.delete(entry.id);
        }
        try {
          const found = await probe10(entry.target.url, entry.target.kind, { ...entry.target, apiKey }, { auto: entry.source === "default" });
          const observedAt = Date.now();
          let catalogModels = found.models;
          let cacheChanged = false;
          if (found.kind === "llamaswap") {
            if (apiKey) {
              const memoryKey = capabilityMemoryKey(entry.id, entry.target.url, apiKey);
              catalogModels = rememberModels(capabilityMemoryCache(capabilityMemory, memoryKey), entry.target.url, found.models).models;
            } else {
              const remembered = rememberModels(cache, entry.target.url, found.models);
              cacheChanged = remembered.changed;
              catalogModels = remembered.models;
            }
          }
          const models = buildModels(entry.id, entry.target.url, catalogModels, apiKey);
          inventory.set(entry.id, {
            identity,
            models,
            lastSuccess: observedAt,
            ...entry.connectionID ? { connectionID: entry.connectionID } : {}
          });
          warned.delete(entry.id);
          return { models, cacheChanged };
        } catch (e) {
          const failedAt = Date.now();
          const held = inventory.get(entry.id);
          if (held && sameIdentity(held.identity, identity) && held.connectionID === entry.connectionID) {
            if (isExpired(held, failedAt)) {
              expire(entry);
              return { models: [], cacheChanged: false };
            }
            warnOnce(entry, "failed", `Target "${entry.id}" probe failed: ${errorMessage3(e)}; keeping its last known models for up to ${INVENTORY_TTL / 60000} minutes`);
            return { models: held.models, cacheChanged: false };
          }
          warnOnce(entry, "failed", `Target "${entry.id}" probe failed: ${errorMessage3(e)}`);
          return { models: [], cacheChanged: false };
        }
      }));
      const planned = new Set(plan.map((entry) => entry.id));
      for (const id of [...inventory.keys()]) {
        if (!planned.has(id))
          inventory.delete(id);
      }
      const activeMemory = new Set(plan.map((entry) => capabilityMemoryKey(entry.id, entry.target.url, resolveEnv(entry.target.apiKey || (entry.source === "default" ? "" : sharedKey)))));
      pruneCapabilityMemory(capabilityMemory, activeMemory);
      if (results.some((result) => result.cacheChanged))
        await writeCapabilityCache(cache);
      return results.flatMap((result) => result.models).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }
    if (getProviderApiKey({ options: ctx.options }) && ctx.options.includeDefaults !== false) {
      warn("A provider-wide apiKey is configured, so built-in default targets are skipped; add any default endpoint you use as an explicit target to include it.");
    }
    await ctx.integration.transform((editor) => {
      editor.update(LOCAL_TARGETS_INTEGRATION_ID, (integration) => {
        integration.name = LOCAL_TARGETS_INTEGRATION_NAME;
      });
      editor.method.update({
        integrationID: LOCAL_TARGETS_INTEGRATION_ID,
        method: {
          id: TARGET_METHOD_ID,
          type: "oauth",
          label: "Add Custom Target",
          form: [
            {
              key: "target",
              type: "string",
              title: "Target ID",
              description: "Lowercase letters, numbers, - or _",
              placeholder: "studio",
              pattern: TARGET_ID_PATTERN,
              required: true
            },
            {
              key: "baseURL",
              type: "string",
              title: "Server URL",
              placeholder: "http://192.168.1.10:1234",
              required: true
            },
            {
              key: "apiKey",
              type: "string",
              title: "API key",
              description: "Leave empty if the server has none, or use {env:VAR} to read it from the environment",
              placeholder: "no key"
            },
            {
              key: "models",
              type: "string",
              title: "Which models should be listed?",
              default: "loaded",
              options: [
                { label: "Loaded models only", value: "loaded" },
                {
                  label: "All models the server offers",
                  value: "all",
                  description: "llama-swap, LM Studio, Ollama or oMLX; listing does not load a model"
                }
              ]
            }
          ]
        },
        async authorize(answer) {
          const id = typeof answer.target === "string" ? answer.target.trim() : "";
          const url = trimURL(typeof answer.baseURL === "string" ? answer.baseURL : "");
          const entered = typeof answer.apiKey === "string" ? answer.apiKey.trim() : "";
          const apiKey = entered.toLowerCase() === "none" ? "" : entered;
          const includeUnloaded = answer.models === "all";
          if (!new RegExp(TARGET_ID_PATTERN).test(id)) {
            throw new Error("Target ID must use lowercase letters, numbers, - or _");
          }
          if (!url)
            throw new Error("URL is required");
          const found = await probe10(url, undefined, { apiKey: resolveEnv(apiKey), includeUnloaded });
          const metadata = { target: id, url, kind: found.kind, includeUnloaded };
          return {
            url: "",
            instructions: `Found ${found.kind} at ${url}. Saving target "${id}".`,
            mode: "auto",
            callback: Promise.resolve({
              type: "oauth",
              methodID: TARGET_METHOD_ID,
              access: apiKey,
              refresh: "",
              expires: 0,
              metadata
            })
          };
        },
        label: (credential) => readMetadata(credential.metadata)?.target
      });
    });
    const initial = await probeAll();
    const source = { models: initial };
    let published = JSON.stringify(initial);
    let publishedModels = initial;
    let pendingPublication = false;
    let publicationWarned = false;
    let disposed = false;
    let refreshing;
    function refresh() {
      if (disposed)
        return Promise.resolve();
      refreshing ??= (async () => {
        const models = await probeAll();
        if (disposed)
          return;
        const next = JSON.stringify(models);
        if (next === published && !pendingPublication)
          return;
        source.models = models;
        try {
          await ctx.provider.reload();
          if (disposed)
            return;
          published = next;
          publishedModels = models;
          pendingPublication = false;
          publicationWarned = false;
        } catch (e) {
          if (disposed)
            return;
          pendingPublication = true;
          source.models = publishedModels;
          if (!publicationWarned) {
            publicationWarned = true;
            warn(`Provider reload failed: ${errorMessage3(e)}; retrying on the next refresh`);
          }
        }
      })().catch((e) => {
        if (!disposed)
          warn(`Refresh failed: ${errorMessage3(e)}`);
      }).finally(() => {
        refreshing = undefined;
      });
      return refreshing;
    }
    await ctx.provider.transform((editor) => {
      if (editor.get(LOCAL_PROVIDER_ID)) {
        editor.update(LOCAL_PROVIDER_ID, (provider) => {
          provider.activation = "enabled";
          provider.package ||= V2_OPENAI_COMPATIBLE_PACKAGE;
          Object.assign(provider, { integrationID: LOCAL_PROVIDER_INTEGRATION_ID });
        });
        editor.models.set(LOCAL_PROVIDER_ID, source.models);
        return;
      }
      editor.add({
        info: {
          id: LOCAL_PROVIDER_ID,
          name: LOCAL_PROVIDER_NAME,
          activation: "enabled",
          package: V2_OPENAI_COMPATIBLE_PACKAGE,
          integrationID: LOCAL_PROVIDER_INTEGRATION_ID
        },
        models: source.models
      });
    });
    const abort = new AbortController;
    const timer = setInterval(refresh, REFRESH_INTERVAL);
    (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: abort.signal })) {
          if (event.type === "credential.updated")
            refresh();
        }
      } catch (e) {
        if (!abort.signal.aborted)
          warn(`Event stream stopped: ${errorMessage3(e)}`);
      }
    })();
    return () => {
      disposed = true;
      clearInterval(timer);
      abort.abort();
    };
  }
};

// src/index.ts
var plugin2 = {
  ...LocalProviderPluginV2,
  server: LocalProviderPlugin
};
var index_default = plugin2;
export {
  DEFAULT_CONTEXT,
  KINDS,
  LEGACY_TARGET_ID,
  LOCAL_PLUGIN_ID,
  LOCAL_PLUGIN_SERVICE,
  LOCAL_PROVIDER_ID,
  LOCAL_PROVIDER_INTEGRATION_ID,
  LOCAL_PROVIDER_NAME,
  LOCAL_TARGETS_INTEGRATION_ID,
  LOCAL_TARGETS_INTEGRATION_NAME,
  LocalProviderPlugin,
  LocalProviderPluginV2,
  MAX_OUTPUT,
  OPENAI_COMPATIBLE_NPM,
  V2_OPENAI_COMPATIBLE_PACKAGE,
  index_default as default,
  detect10 as detect,
  probe10 as probe
};
