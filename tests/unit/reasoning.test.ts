import { afterEach, describe, expect, mock, test } from "bun:test"
import { buildModels } from "../../src/models"
import { probe } from "../../src/probe"
import { modelFromListing } from "../../src/providers/openai"

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

const endpoint = "http://reasoning.test"

function serve(routes: Record<string, unknown>) {
  const calls: string[] = []
  globalThis.fetch = mock(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    calls.push(url)
    return url in routes ? Response.json(routes[url]) : new Response(null, { status: 404 })
  }) as unknown as typeof fetch
  return calls
}

function variants(levels: string[]) {
  return levels.map((id) => ({ id, effort: id }))
}

describe("Advertised reasoning effort", () => {
  test("preserves the advertised order, removes duplicates and leaves engine defaults alone", () => {
    const model = modelFromListing({
      id: "synthetic-reasoner", capabilities: { reasoning: true, reasoning_efforts: ["default", "high", "low", "high", "xhigh", 42, "bad#value"] },
    })
    expect(model.reasoningVariants).toEqual(variants(["high", "low", "xhigh"]))
    const [info] = buildModels("test-target", endpoint, [model], "dummy-key")
    expect(info?.variants).toEqual(["high", "low", "xhigh"].map((id) => ({ id, settings: { reasoningEffort: id } })))
    expect(info?.id).toBe("test-target/synthetic-reasoner")
    expect(info?.modelID).toBe("synthetic-reasoner")
    expect(info?.settings).toEqual({ baseURL: endpoint + "/v1", apiKey: "dummy-key" })
  })

  test("recognizes documented proxy formats without inventing options from a capability flag", () => {
    expect(modelFromListing({ id: "test", reasoning: { supported_efforts: ["off", "max"] } }).reasoningVariants).toEqual(variants(["off", "max"]))
    expect(modelFromListing({ id: "test", reasoning: { mandatory: true, supported_efforts: ["off", "none", "high"] } }).reasoningVariants).toEqual(variants(["high"]))
    expect(modelFromListing({ id: "test", reasoning_options: { type: "effort", values: ["low"] } }).reasoningVariants).toEqual(variants(["low"]))
    expect(modelFromListing({ id: "test", reasoning_options: [{ type: "budget" }, { type: "effort", values: ["low"] }] }).reasoningVariants).toEqual(variants(["low"]))
    expect(modelFromListing({ id: "test", meta: { llamaswap: { reasoning: { supported: true, efforts: ["medium"] } } } }).reasoningVariants).toEqual(variants(["medium"]))
    expect(modelFromListing({ id: "test", capabilities: { reasoning: true } }).reasoningVariants).toBeUndefined()
    expect(modelFromListing({ id: "test", supported_parameters: ["reasoning_effort"] }).reasoningVariants).toBeUndefined()
    expect(modelFromListing({ id: "test", capabilities: { reasoning_efforts: [42] }, reasoning: { supported_efforts: ["high"] } }).reasoningVariants).toEqual(variants(["high"]))
    expect(modelFromListing({ id: "test", capabilities: { reasoning: false }, reasoning: { supported_efforts: ["high"] } }).reasoningVariants).toEqual([])
    expect(buildModels("test-target", endpoint, [modelFromListing({ id: "test" })])[0]?.variants).toEqual([])
  })

  test("does not invent intermediate levels or change an engine's unusual effort names", () => {
    const model = modelFromListing({
      id: "test",
      reasoning: { mandatory: true, supported_efforts: ["max", "high", "low"], default_effort: "max" },
    })
    const [info] = buildModels("test-target", endpoint, [model])
    expect(info?.variants).toEqual(["max", "high", "low"].map((id) => ({ id, settings: { reasoningEffort: id } })))
    expect(info?.settings).toEqual({ baseURL: `${endpoint}/v1` })

    const unusual = modelFromListing({ id: "test", reasoning: { supported_efforts: ["none", "extra-high", "ultra"] } })
    expect(unusual.reasoningVariants).toEqual(variants(["none", "extra-high", "ultra"]))
  })

  test("retains explicit effort in a vLLM listing", async () => {
    serve({ [`${endpoint}/v1/models`]: { data: [{ id: "test", owned_by: "vllm", max_model_len: 8192, reasoning: { supported_efforts: ["low", "high"] } }] } })
    const result = await probe(endpoint, "vllm")
    expect(result.models[0]?.reasoningVariants).toEqual(variants(["low", "high"]))
  })

  test("reads the running llama.cpp template's explicitly advertised options", async () => {
    const calls = serve({
      [`${endpoint}/v1/models`]: { data: [
        { id: "test", owned_by: "llama-swap" },
        { id: "explicit", owned_by: "llama-swap", capabilities: { reasoning: true, reasoning_efforts: ["max"] } },
      ] },
      [`${endpoint}/running`]: { running: [{ model: "test", state: "ready" }, { model: "explicit", state: "ready" }] },
      [`${endpoint}/upstream/test/props`]: { default_generation_settings: { n_ctx: 8192 }, chat_template_caps: { reasoning_effort_options: ["none", "high", "low"], reasoning_effort_levels: ["high"], reasoning_effort_rejected: ["low"] } },
      [`${endpoint}/upstream/explicit/props`]: { default_generation_settings: { n_ctx: 8192 }, chat_template_caps: { reasoning_effort_options: ["low", "high"] } },
    })
    const result = await probe(endpoint, "llamaswap", { url: endpoint, includeUnloaded: true })
    expect(result.models[0]?.reasoningVariants).toEqual(variants(["none", "high"]))
    expect(result.models[1]?.reasoningVariants).toEqual(variants(["max"]))
    expect(calls).toContain(`${endpoint}/upstream/test/props`)
  })

  test("uses listing metadata for unloaded models without probing their running engines", async () => {
    const calls = serve({
      [`${endpoint}/v1/models`]: { data: [{ id: "test", owned_by: "llama-swap", capabilities: { reasoning: true, reasoning_efforts: ["max"] } }] },
      [`${endpoint}/running`]: { running: [] },
    })
    const result = await probe(endpoint, "llamaswap", { url: endpoint, includeUnloaded: true })
    expect(result.models[0]?.reasoningVariants).toEqual(variants(["max"]))
    expect(calls.some((url) => url.includes("/upstream/"))).toBe(false)
  })

  test("uses Ollama's named thinking controls and maps explicit boolean-only controls", async () => {
    const calls: string[] = []
    globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      if (url === endpoint) return new Response("Ollama is running")
      if (url === `${endpoint}/api/ps`) return Response.json({ models: ["named", "toggle", "plain"].map((name) => ({ name, context_length: 8192 })) })
      if (url === `${endpoint}/api/show`) {
        const model = JSON.parse(String(init?.body)).model
        const values = model === "named" ? ["low", "high", false] : model === "toggle" ? [true, false] : [false]
        return Response.json({ capabilities: ["completion"], thinking: { values } })
      }
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch
    const result = await probe(endpoint, "ollama")
    expect(result.models.map(({ id, reasoningVariants }) => ({ id, reasoningVariants }))).toEqual([
      { id: "named", reasoningVariants: variants(["none", "low", "high"]) },
      { id: "toggle", reasoningVariants: [{ id: "none", effort: "none" }, { id: "on", effort: "medium" }] },
      { id: "plain", reasoningVariants: [] },
    ])
    expect(calls.filter((url) => url === `${endpoint}/api/show`)).toHaveLength(3)
  })

  test("uses only string effort choices advertised by oMLX status", async () => {
    serve({
      [`${endpoint}/health`]: { engine_pool: { model_count: 1 } },
      [`${endpoint}/v1/models/status`]: { models: [{ id: "test", loaded: true, model_type: "llm", reasoning_levels: ["low", 0, "high"] }] },
    })
    const result = await probe(endpoint, "omlx")
    expect(result.models[0]?.reasoningVariants).toEqual(variants(["low", "high"]))
  })

  test("oMLX distinguishes thinking toggles from model effort levels", async () => {
    serve({
      [`${endpoint}/health`]: { engine_pool: { model_count: 2 } },
      [`${endpoint}/v1/models/status`]: { models: [
        { id: "toggle", loaded: true, model_type: "llm", reasoning_levels: ["off", "on"] },
        { id: "effort", loaded: true, model_type: "llm", reasoning_levels: ["off", "high"] },
      ] },
    })
    const result = await probe(endpoint, "omlx")
    const models = buildModels("test-target", endpoint, result.models)
    expect(models[0]?.variants).toEqual([
      { id: "off", body: { enable_thinking: false } },
      { id: "on", body: { enable_thinking: true } },
    ])
    expect(models[1]?.variants).toEqual([
      { id: "off", body: { enable_thinking: false } },
      { id: "high", settings: { reasoningEffort: "high" }, body: { enable_thinking: true } },
    ])
  })
})
