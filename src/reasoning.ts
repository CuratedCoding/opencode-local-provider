import type { ReasoningVariant } from "./types"

// OpenCode uses `default` to leave the engine's own setting in effect. A
// variant's ID is also part of its model reference, so skip malformed IDs.
export function effortVariants(levels: unknown): ReasoningVariant[] | undefined {
  if (!Array.isArray(levels)) return undefined
  const names = levels.filter((level): level is string =>
    typeof level === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(level),
  )
  if (levels.length > 0 && names.length === 0) return undefined
  return [...new Set(names)].filter((level) => level !== "default").map((effort) => ({ id: effort, effort }))
}

export function thinkingToggle(id: "on" | "off"): ReasoningVariant {
  return { id, body: { enable_thinking: id === "on" } }
}
