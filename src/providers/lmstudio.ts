import { z } from "zod"
import { effortVariants } from "../reasoning"
import type { LocalModel, LocalTarget, ReasoningVariant } from "../types"
import { warnProvider, type ProviderImpl } from "./shared"

const GreetingResponseSchema = z.object({
  lmstudio: z.boolean().optional(),
})

// v0 records are validated one by one so one malformed entry cannot hide the
// rest of the inventory. `type` and `state` are required by the v0 schema;
// an unknown but present type is a valid unsupported record and is skipped.
const ModelItemSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  state: z.string().min(1),
  loaded_context_length: z.number().optional(),
  max_context_length: z.number().optional(),
  capabilities: z.array(z.string()).optional(),
})

const ModelsResponseSchema = z.object({
  data: z.array(z.unknown()),
})

const NativeModelsSchema = z.object({ models: z.array(z.unknown()) })
const NativeModelSchema = z.object({
  key: z.string().min(1),
  type: z.string(),
  loaded_instances: z.array(z.unknown()).optional(),
  variants: z.array(z.unknown()).optional(),
  selected_variant: z.unknown().optional(),
  capabilities: z.unknown().optional(),
})
const NativeCapabilitiesSchema = z.object({
  reasoning: z.object({ allowed_options: z.unknown().optional() }).nullish(),
})
const NativeInstanceSchema = z.object({ id: z.string().min(1) })

async function reasoningCatalog(url: string, headers?: Record<string, string>) {
  const result = new Map<string, ReasoningVariant[] | undefined>()
  try {
    const res = await fetch(url + "/api/v1/models", { headers, signal: AbortSignal.timeout(1000) })
    if (!res.ok) return result
    const listing = NativeModelsSchema.safeParse(await res.json())
    if (!listing.success) return result
    for (const raw of listing.data.models) {
      const parsed = NativeModelSchema.safeParse(raw)
      if (!parsed.success || !["llm", "vlm"].includes(parsed.data.type)) continue
      const model = parsed.data
      const capabilities = NativeCapabilitiesSchema.safeParse(model.capabilities)
      const variants = effortVariants(capabilities.success ? capabilities.data.reasoning?.allowed_options : undefined)?.map((variant) =>
        variant.id === "off" ? { id: variant.id, effort: "none" } : variant,
      )
      const ids = new Set([model.key])
      for (const instance of model.loaded_instances ?? []) {
        const loaded = NativeInstanceSchema.safeParse(instance)
        if (loaded.success) ids.add(loaded.data.id)
      }
      for (const variant of [...(model.variants ?? []), model.selected_variant]) {
        if (typeof variant === "string" && variant) ids.add(variant)
      }
      // An ambiguous alias must not borrow another model's controls.
      for (const id of ids) result.set(id, result.has(id) ? undefined : variants)
    }
  } catch {}
  return result
}

function positive(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined
}

async function detect(url: string, headers?: Record<string, string>) {
  try {
    const res = await fetch(url + "/lmstudio-greeting", {
      headers,
      signal: AbortSignal.timeout(1000),
    })
    if (!res.ok) return false
    const parsed = GreetingResponseSchema.safeParse(await res.json())
    if (!parsed.success) return false
    return parsed.data.lmstudio === true
  } catch {
    return false
  }
}

async function probe(
  url: string,
  headers?: Record<string, string>,
  target?: LocalTarget,
): Promise<LocalModel[]> {
  // Keep the v0 inventory and routing identities. Query the newer metadata
  // API in parallel; failure or older servers without it are nonfatal.
  const [res, reasoning] = await Promise.all([
    fetch(url + "/api/v0/models", { headers, signal: AbortSignal.timeout(1000) }),
    reasoningCatalog(url, headers),
  ])
  if (!res.ok) throw new Error(`LM Studio probe failed: ${res.status}`)

  let body: z.infer<typeof ModelsResponseSchema>
  try {
    body = ModelsResponseSchema.parse(await res.json())
  } catch {
    throw new Error("LM Studio probe failed: invalid response")
  }

  const records: Array<z.infer<typeof ModelItemSchema>> = []
  let invalid = 0
  for (const raw of body.data) {
    const parsed = ModelItemSchema.safeParse(raw)
    if (parsed.success) records.push(parsed.data)
    else invalid += 1
  }
  // A valid `data` array with no usable records is authoritative only when
  // every record itself was well formed (e.g. embeddings-only). If records
  // were malformed, the inventory is unavailable rather than empty.
  if (!records.length && invalid) throw new Error("LM Studio probe failed: invalid response")
  if (invalid) {
    warnProvider(`LM Studio listing skipped ${invalid} invalid model record${invalid === 1 ? "" : "s"}`)
  }

  const loadedOnly = target?.includeUnloaded !== true
  return records
    .filter((item) => item.type === "llm" || item.type === "vlm")
    .filter((item) => !loadedOnly || item.state === "loaded")
    .map((item) => {
      const reasoningVariants = reasoning.get(item.id)
      return {
        id: item.id,
        // Loaded context is measured; max_context_length is the advertised
        // ceiling for downloaded models. Unknown values fall back downstream.
        context: positive(item.loaded_context_length) ?? positive(item.max_context_length) ?? 0,
        toolcall: item.capabilities?.includes("tool_use") ?? false,
        vision: item.type === "vlm",
        ...(reasoningVariants !== undefined ? { reasoningVariants } : {}),
      }
    })
}

const lmstudio: ProviderImpl = {
  detect,
  probe,
}

export default lmstudio
