import { z } from "zod"
import { effortVariants } from "../reasoning"
import type { LocalModel } from "../types"
import type { ProviderImpl } from "./shared"

const HealthSchema = z.object({
  status: z.string().optional(),
  loaded_model: z.string().nullable().optional(),
  loaded_context_size: z.number().nullable().optional(),
  loaded_tool_parser: z.string().nullable().optional(),
})

const ModelsSchema = z.object({ data: z.array(z.unknown()) })
const ModelSchema = z.object({
  id: z.string(),
  loaded: z.boolean().optional(),
  reasoning_efforts: z.unknown().optional(),
})

async function reasoningForModel(url: string, id: string, headers?: Record<string, string>) {
  try {
    const res = await fetch(url + "/v1/models", { headers, signal: AbortSignal.timeout(1000) })
    if (!res.ok) return undefined
    const listing = ModelsSchema.safeParse(await res.json())
    if (!listing.success) return undefined
    // Health determines the inventory; enrich only its exact, still-loaded
    // identity. Older servers may omit this optional metadata.
    const matches = listing.data.data.flatMap((raw) => {
      const item = ModelSchema.safeParse(raw)
      return item.success && item.data.id === id && item.data.loaded === true ? [item.data] : []
    })
    if (matches.length === 1) return effortVariants(matches[0]?.reasoning_efforts)
  } catch {}
  return undefined
}

async function runtimeHealth(url: string, headers?: Record<string, string>, timeout = 1000) {
  const res = await fetch(url + "/health", {
    headers,
    signal: AbortSignal.timeout(timeout),
  })

  if (!res.ok) {
    return null
  }
  
  return HealthSchema.parse(await res.json())
}

async function detect(url: string, headers?: Record<string, string>) {
  try {
    const res = await fetch(url + "/health", {
      headers,
      signal: AbortSignal.timeout(1000),
    })

    if (!res.ok) {
      return false
    }

    return res.headers.get("Server")?.toLowerCase().includes("mlx_vlm") ?? false
  } catch {
    return false
  }
}

async function probe(url: string, headers?: Record<string, string>): Promise<LocalModel[]> {
  const health = await runtimeHealth(url, headers)
  if (!health) {
    throw new Error("MLX-VLM probe failed: health endpoint unavailable")
  }
  
  const loadedModel = health.loaded_model ?? undefined
  if (!loadedModel) {
    return []
  }
  const reasoningVariants = await reasoningForModel(url, loadedModel, headers)

  return [
    {
      id: loadedModel,
      context: health.loaded_context_size ?? 0,
      toolcall: health.loaded_tool_parser !== undefined && health.loaded_tool_parser !== null,
      // mlx-vlm is for VLMs by definition
      vision: true,
      ...(reasoningVariants !== undefined ? { reasoningVariants } : {}),
    },
  ]
}

const mlxvlm: ProviderImpl = {
  detect,
  probe,
}

export default mlxvlm
