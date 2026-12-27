import { z } from "zod"
import { effortVariants } from "../reasoning"
import type { LocalModel, ReasoningVariant } from "../types"
import type { ProviderImpl } from "./shared"

const PropsSchema = z.object({
  default_generation_settings: z
    .object({ n_ctx: z.number().optional() })
    .optional(),
  modalities: z.object({ vision: z.boolean().optional() }).nullish(),
  chat_template_caps: z.object({
    supports_tools: z.boolean().optional(),
    reasoning_effort_levels: z.unknown().optional(),
    reasoning_effort_options: z.unknown().optional(),
    reasoning_effort_rejected: z.unknown().optional(),
  }).nullish(),
})

const SlotsSchema = z.array(z.object({ n_ctx: z.number().optional() }))

const ModelsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        meta: z.record(z.string(), z.unknown()).nullable().optional(),
      }),
    )
    .optional(),
})

export type RuntimeInfo = {
  context?: number
  vision?: boolean
  toolcall?: boolean
  reasoningVariants?: ReasoningVariant[]
}

// What a running llama-server reports about the model it has loaded.
export async function runtimeInfo(url: string, headers?: Record<string, string>): Promise<RuntimeInfo> {
  const info: RuntimeInfo = {}
  try {
    const propsRes = await fetch(url + "/props", {
      headers,
      signal: AbortSignal.timeout(1000),
    })
    if (propsRes.ok) {
      const parsed = PropsSchema.parse(await propsRes.json())
      info.vision = parsed.modalities?.vision
      info.toolcall = parsed.chat_template_caps?.supports_tools
      const variants = effortVariants(parsed.chat_template_caps?.reasoning_effort_options) ??
        effortVariants(parsed.chat_template_caps?.reasoning_effort_levels)
      if (variants !== undefined) {
        const rejected = parsed.chat_template_caps?.reasoning_effort_rejected
        info.reasoningVariants = variants.filter(({ effort }) => !Array.isArray(rejected) || !rejected.includes(effort))
      }
      if (parsed.default_generation_settings?.n_ctx) {
        info.context = parsed.default_generation_settings.n_ctx
        return info
      }
    }
  } catch {}

  const context = await slotsContext(url, headers)
  return context ? { ...info, context } : info
}

export async function runtimeContext(url: string, headers?: Record<string, string>) {
  return (await runtimeInfo(url, headers)).context ?? null
}

async function slotsContext(url: string, headers?: Record<string, string>) {
  try {
    const slotsRes = await fetch(url + "/slots", {
      headers,
      signal: AbortSignal.timeout(1000),
    })
    if (slotsRes.ok) {
      const parsed = SlotsSchema.parse(await slotsRes.json())
      const loaded = parsed.find(
        (slot) => slot.n_ctx && slot.n_ctx > 0,
      )?.n_ctx
      if (loaded) return loaded
    }
  } catch {}

  return null
}

async function detect(url: string, headers?: Record<string, string>) {
  try {
    const res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(1000),
    })
    if (!res.ok) return false
    return res.headers.get("Server")?.toLowerCase() === "llama.cpp"
  } catch {
    return false
  }
}

async function probe(url: string, headers?: Record<string, string>): Promise<LocalModel[]> {
  // `/props` reports capabilities even when it has no context, in which case
  // runtimeInfo falls back to slots while keeping those flags.
  const running = await runtimeInfo(url, headers)
  const res = await fetch(url + "/v1/models", {
    headers,
    signal: AbortSignal.timeout(1000),
  })
  if (!res.ok) throw new Error(`llama.cpp probe failed: ${res.status}`)
  const body = ModelsResponseSchema.parse(await res.json())

  return (body.data ?? []).map((item) => ({
    id: item.id,
    context: Number(
      running.context ??
        item.meta?.n_ctx ??
        item.meta?.n_ctx_train ??
        0,
    ),
    toolcall: running.toolcall ?? false,
    vision: running.vision ?? false,
    ...(running.reasoningVariants !== undefined ? { reasoningVariants: running.reasoningVariants } : {}),
  }))
}

const llamacpp: ProviderImpl = {
  detect,
  probe,
}

export default llamacpp
