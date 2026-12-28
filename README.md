# *opencode-local-provider* OpenCode Plugin

![OpenCode local provider model picker and reasoning effort options](assets/opencode-local-provider.jpg)

> CuratedCoding's repair of [thedonmon/opencode-local-provider](https://github.com/thedonmon/opencode-local-provider), based on version 0.3.1 of `@0xdon0/opencode-local-provider` and originally forked from [goniz/opencode-local-provider](https://github.com/goniz/opencode-local-provider). Install only one variant at a time.

**Current CuratedCoding release** · [v0.3.1-curated.4](https://github.com/CuratedCoding/opencode-local-provider/releases/tag/v0.3.1-curated.4) · [Installation](#install) · [Uninstall and rollback](#uninstall-or-switch-versions)

## New in v0.3.1-curated.4 — Automatic reasoning and effort selection

OpenCode v2 now discovers the reasoning controls advertised by connected local inference engines and presents them in its model variant picker. This is a new capability introduced by the CuratedCoding fork, extending the original project's and immediate fork's model discovery.

- Select the exact effort levels a server advertises, including unusual names such as `max`, `xhigh` or `extra-high`, and supported thinking toggles.
- Use the model engine's default reasoning behavior when no variant is selected.
- Preserve explicit per-model user overrides and automatically refresh available choices when server metadata changes.

Discovery supports advertised capabilities from llama-swap, llama.cpp, Ollama, LM Studio, oMLX, MLX-VLM, Exo, and compatible model catalogs. See [Reasoning and effort](#reasoning-and-effort-opencode-v2) for supported metadata sources and manual configuration when an engine has no advertised effort list.

## What CuratedCoding corrected

The repairs are based on the [immediate fork's 0.3.1 release](https://github.com/thedonmon/opencode-local-provider/tree/dbf040a571fc89d37ca29e92c78f38a59fda7017). They preserve the original model IDs, target routing and existing OpenCode v1 and v2 plugin interfaces.

### Model discovery and OpenCode v2 reliability

- **Transient network failures.** Retain each target's last successful model inventory in memory within a five-minute freshness window, evaluated on refresh. A successful empty inventory, target removal or change of route or credential identity invalidates the relevant retained models. Recovery publishes the current inventory at the next successful refresh.
- **Saved targets and credentials.** Handle integration lookup failures and individual credential failures as temporary unavailability. Known unavailable targets retain their identity and skip probing until their credentials are verified. Resolve credentials independently and concurrently. Duplicate saved targets respect the newest connection, and a known unresolved connection blocks fallback to another connection or implicit endpoint. Authoritative changes invalidate the old inventory.
- **Failed catalog publication.** Preserve the last successfully published model set and retry a failed OpenCode provider reload even if the next discovery result is identical. Restore the previous staged state after failure and replay the current candidate at the next refresh.
- **Refresh lifecycle.** Retain existing refresh coalescing, keep model ordering stable to avoid unnecessary reloads, and prevent an in-flight discovery from initiating publication after plugin teardown. Configured-target failure and expiry warnings are emitted on state transitions, while unavailable implicit defaults stay quiet.
- **Cold-start discovery.** Register the saved-target integration before the initial model probe so already-resolvable saved connections are included in the first catalog. An isolated OpenCode host test reduced saved-target discovery from roughly 63 seconds to about two seconds, with the explicit-target control still discovering its model on the first request.
- **Reasoning variants.** Expose explicitly advertised model effort levels in OpenCode v2 and pass the selected effort through its OpenAI-compatible transport. Leave the model engine's default in effect when a variant has not been selected.

### Backend and inventory corrections

- **Explicit backend selection.** Use the configured backend's detector first. Automatic discovery remains available for unnamed backends and built-in defaults, and mismatches produce diagnostics.
- **LM Studio and oMLX.** Support listing downloaded or unloaded LLM and VLM inventory when `includeUnloaded` is enabled. Keep the default loaded-only behavior. Validate records individually, preserve valid models alongside malformed entries, and distinguish an entirely malformed response from an authoritative empty inventory.
- **Ollama.** Support downloaded models through `/api/tags` while using `/api/ps` for measured loaded-model context. Fetch optional metadata once per model with a four-request concurrency limit, tolerate individual metadata failures and malformed records, and retain loaded-only behavior by default. Inventory requests are metadata-only.
- **llama-swap.** Treat a failed or malformed `/running` response as unavailable status, retaining the existing loaded-only catalog within the freshness window. All-model discovery continues from the authoritative listing, with runtime queries restricted to models confirmed running. Preserve reported tool and vision capabilities even when runtime context is unavailable.
- **llama.cpp.** Use the tool-calling and vision capabilities reported by `/props`, including explicit false values, and retain them when context must be obtained from slots.
- **Generic OpenAI-compatible servers.** Use declared model types, modalities and capabilities to filter embedding-only and other explicitly non-chat models. Preserve valid text-chat models with additional capabilities and models with unknown metadata. Recognize tool and vision capability evidence in arrays, maps, supported parameters and input modalities.

- **vLLM.** Detect Python and Rust vLLM frontends by model ownership, including behind a proxy that changes the HTTP `Server` header. Handle empty inventories for explicitly configured targets, nullable context metadata and reported non-chat models. Use explicit capability metadata when available and preserve existing fallbacks for cards without it.
- **Exo.** Recover detection of an empty model listing when the server reports the distinctive Exo cluster-state structure. Distinguish an authoritative empty state from a malformed response and respect runner readiness and reported vision capabilities.

### Credential isolation and capability caching

- **Scope shared API keys.** In both OpenCode v1 and v2, a provider-wide key applies to explicitly configured targets only. Implicit default endpoints are skipped while a shared key is configured. Individual target keys remain supported.
- **Accurate capability memory.** Explicitly reported context and boolean capabilities take precedence over remembered values. Partial observations update only the fields they actually report, and malformed cache entries are ignored while valid legacy entries remain usable.
- **Isolate authenticated targets.** llama-swap capability memory for keyed targets is confined to the plugin instance and scoped by target, URL and credential. Removing a target or changing its URL or effective key prunes its former capability memory. Anonymous llama-swap targets retain their existing persistent cache.
- **Cache resilience.** Use unique temporary files and atomic renames for v1 cache writes. In v2, discovery and publication continue through missing, malformed or unavailable cache storage and failed writes.

### Installation and verification

- Publish a versioned, compiled GitHub package installable through OpenCode's standard `plugin add` command, with a downloadable npm archive, pinned direct dependencies, and documented upgrade, uninstall and rollback steps.
- Expand regression coverage to 140 passing unit tests. Typechecking and bundle compilation pass. Synthetic model discovery and authentication have been verified on OpenCode 1.18.29, 1.18.31, 2.6.1, 2.6.4 and 2.6.5. Native GitHub installation, saved-target startup, session resume and model-override checks cover OpenCode v2. Reasoning variant request payloads were verified using synthetic endpoints on v2.6.1, v2.6.5 and v2.6.7. See the manually triggered [Batch Validation workflow](https://github.com/CuratedCoding/opencode-local-provider/actions/workflows/batch-validation.yml).

Inventory retention is scoped to the running v2 plugin instance. A fresh startup still requires successful discovery, and the synthetic validation exercises provider behavior without running real models.

## Functionality inherited from the upstream projects

- [Original project, v0.1.8](https://github.com/goniz/opencode-local-provider/tree/feb690b208c6a567fcb2adcc9e04dc81c9430aab) provided the single `local` provider, multiple named targets, automatic detection of eight local backends, loaded-model discovery and target-specific routing.
- [Immediate fork, v0.3.1](https://github.com/thedonmon/opencode-local-provider/tree/dbf040a571fc89d37ca29e92c78f38a59fda7017) added per-target API keys and environment references, the `/connect` custom-target flow, generic OpenAI-compatible discovery, the option to list all llama-swap models, remembered context sizes, model overrides, OpenCode v2 support and the fix for a stale local-provider credential after upgrading to v2.

OpenCode plugin that adds a single `local` provider with runtime model detection for local OpenAI-compatible servers.

It currently supports the following local backends:
- Ollama
- LM Studio
- llama.cpp server
- vLLM
- Exo
- llama-swap
- oMLX
- MLX-VLM
- Any other server with an OpenAI-compatible `/v1/models` endpoint (`openai`, used when nothing more specific matches)

Instead of creating one provider per server, this plugin keeps one `local` provider and lets you register multiple named targets. Each target is probed at runtime, and its models are exposed automatically.

## Features

- Adds a `local` provider to OpenCode
- Supports multiple servers under one provider
- Includes supported default `127.0.0.1` targets automatically
- Detects models at runtime and fills in context size, tool calling, and vision support where the server reports them
- Routes each model to the correct target URL
- Optional API key per target, sent as `Authorization: Bearer <key>`
- Uses OpenCode global config, not project-local config

## Example

https://github.com/user-attachments/assets/8693fd22-c311-4cb4-913b-93d5a531b23c

## Install

On OpenCode v2, install the pinned release directly from GitHub:

```sh
opencode plugin add github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4
```

If switching from an existing local-provider build, first follow the [uninstall instructions below](#uninstall-or-switch-versions). To preserve existing plugin options and model overrides, you can instead replace its package specifier with `github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4` in your global OpenCode configuration. Install while affected OpenCode sessions are idle.

### Installing from the release archive

The compiled npm package is also available from [release v0.3.1-curated.4](https://github.com/CuratedCoding/opencode-local-provider/releases/tag/v0.3.1-curated.4). This method requires Node.js and npm in the same environment where OpenCode runs (including WSL, if applicable).

```sh
cd ~
npm install --prefix ./.opencode-local-provider/0.3.1-curated.4 --omit=dev https://github.com/CuratedCoding/opencode-local-provider/releases/download/v0.3.1-curated.4/curatedcoding-opencode-local-provider-0.3.1-curated.4.tgz
npm root --prefix ./.opencode-local-provider/0.3.1-curated.4
```

Append `/@curatedcoding/opencode-local-provider` to the absolute path printed by the last command. In your OpenCode v2 global configuration, change the `package` value in your existing local-provider plugin entry to that absolute directory. For a new installation, add the directory to the `plugins` array as a package object. Keep any existing `options` and model overrides. On Windows, use forward slashes or escaped backslashes in JSON paths. Install while affected OpenCode sessions are idle.

For OpenCode v1, use the same absolute package directory in the `plugin` array. See [Migrating from v1 to v2](#migrating-from-v1-to-v2) for configuration changes when upgrading OpenCode.

## Uninstall or switch versions

Before uninstalling, select a different model in any project that uses `local/<target>/<model>` as its default. Back up the applicable `opencode.json` or `opencode.jsonc` configuration. OpenCode v2 watches config files, so make the change while affected sessions are idle.

### OpenCode v2

Find the installed plugin with:

```bash
opencode plugin list
```

For example, an older installation may appear as follows:

```text
ID                       VERSION  SOURCE
opencode-local-provider  0.3.1    @0xdon0/opencode-local-provider@0.3.1
```

Copy the entire value from the rightmost **SOURCE** column, including any version, Git reference or local directory. This is the configured package specifier. The first two columns show the plugin ID and its resolved version.

Replace `<SOURCE>` with the copied value in this command:

```bash
opencode plugin remove "<SOURCE>"
```

Common examples (choose the command that matches your **SOURCE** exactly):

| SOURCE shown in `opencode plugin list` | Removal command |
| --- | --- |
| `opencode-local-provider` | `opencode plugin remove "opencode-local-provider"` |
| `@0xdon0/opencode-local-provider` | `opencode plugin remove "@0xdon0/opencode-local-provider"` |
| `@0xdon0/opencode-local-provider@0.3.1` | `opencode plugin remove "@0xdon0/opencode-local-provider@0.3.1"` |
| `github:CuratedCoding/opencode-local-provider#v0.3.1-curated.3` | `opencode plugin remove "github:CuratedCoding/opencode-local-provider#v0.3.1-curated.3"` |
| `github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4` | `opencode plugin remove "github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4"` |

Run `opencode plugin list` again to confirm the old plugin is gone before installing the new build. If the removal command reports that the package is not configured, check the exact entry in the global configuration's `plugins` array. You can also remove that one entry manually. Check project-level configuration for additional entries if the plugin still appears.

If you also want to delete saved server credentials, disconnect the corresponding targets under `/connect` → **Local LLM Servers** before removing the plugin. Remove any unused `providers.local` model overrides and update any `model` settings that reference this provider.

### OpenCode v1

Remove the plugin's entry from the `plugin` array in your global and applicable project configuration. If you no longer need the target settings or model overrides, remove the `provider.local` block as well. Keep a backup if you may reinstall later.

### Switching to a different build

To preserve your configured targets and options, change only the package specifier in the existing plugin entry. Keep the previous specifier for rollback. This also avoids reinstalling the plugin alongside another variant that registers the same `local` provider.

After removing or switching away from this release in all OpenCode configurations, you can uninstall the files installed by npm:

```sh
cd ~
npm uninstall --prefix ./.opencode-local-provider/0.3.1-curated.4 @curatedcoding/opencode-local-provider
```

## Provider Setup

Default targets are enabled automatically for these backends and ports:

- Ollama: `http://127.0.0.1:11434`
- LM Studio: `http://127.0.0.1:1234`
- llama.cpp: `http://127.0.0.1:8080`
- vLLM: `http://127.0.0.1:8000`
- Exo: `http://127.0.0.1:52415`
- llama-swap: `http://127.0.0.1:8080`
- oMLX: `http://127.0.0.1:8000`
- MLX-VLM: `http://127.0.0.1:8080`

If your local servers run on these ports and do not need an API key, you can start using the `local` provider immediately.

**Note: oMLX with API authentication enabled needs a custom target with its API key set (see below).**

## Custom Targets

Add a server on another host or port, or one that needs an API key, with **Add Custom Target**. Run it from the TUI with `/connect` → **Local LLM Provider**, or from the CLI:

```bash
opencode auth login --provider local --method "Add Custom Target"
```

It asks for:

- a target ID, like `studio` or `remote-ollama`
- the server URL, with or without `/v1`
- the server's API key. Leave it empty if the server has none. Enter `{env:VAR_NAME}` to store a reference to an environment variable instead of the key itself
- which models to list: only loaded models, or the server's available/downloaded inventory (supported by llama-swap, LM Studio, Ollama and oMLX). Listing never loads or runs a model

The plugin checks that the server answers before it saves anything, then adds the target to your OpenCode global config. Run it again to add more servers.

`/connect` only lists **Local LLM Provider** once the provider has at least one model. If none of your servers are reachable yet, add the first target from the CLI.

You can also add targets manually in config:

```json
{
  "provider": {
    "local": {
      "options": {
        "includeDefaults": true,
        "targets": {
          "studio": {
            "url": "http://192.168.1.10:1234/v1",
            "kind": "lmstudio"
          },
          "swap": {
            "url": "https://llama-swap.example.com/v1",
            "kind": "llamaswap",
            "apiKey": "{env:LLAMA_SWAP_API_KEY}",
            "includeUnloaded": true
          }
        }
      }
    }
  }
}
```

Target fields:

- `url` (required): the server URL
- `kind` (optional): one of `ollama`, `lmstudio`, `llamacpp`, `vllm`, `exo`, `llamaswap`, `omlx`, `mlxvlm`, `openai`. If you leave it out, the backend is detected. `openai` treats any server as a plain OpenAI-compatible endpoint
- `apiKey` (optional): sent as `Authorization: Bearer <key>` when probing the server and with every chat request to its models. Use `{env:VAR_NAME}` to keep the key out of the config file
- `includeUnloaded` (optional): list the server's available/downloaded models, not only the loaded ones. Supported by llama-swap, LM Studio, Ollama and oMLX. The plugin reads listings, tags and status metadata only; it never loads, pulls or invokes a model. Ollama unloaded models fall back to the default context because only `/api/ps` reports a measured context

Explicit targets override the built-in defaults when they use the same ID. If `provider.local.options.apiKey` is set, built-in default targets are skipped so that key is never sent to an endpoint you did not configure; only explicit targets (and a legacy `baseURL`) are probed and listed, and the shared key applies to those without an `apiKey` of their own. Add any default endpoint you use as an explicit target to receive the shared key, or remove the shared key to re-enable the automatic defaults.

With `includeDefaults: true`, the built-in default `127.0.0.1` targets are also checked at runtime even though they are not written into config, unless a provider-wide `apiKey` is set (see above). Set it to `false` if you only use custom targets.

## OpenCode v2

The same package works with OpenCode v2. Setup differs in a few places:

- **Adding a server:** run `/connect` → **Local LLM Servers** → **Add Custom Target**. It asks the same questions and checks the server the same way. Each target is saved as one of that integration's connections, with its API key kept in OpenCode's credential store, so you remove a target by removing its connection there.
- **Config targets:** v2 has no `provider.local.options`. Put `targets`, `includeDefaults` and a shared `apiKey` in the plugin's own entry instead:

  ```json
  {
    "plugins": [
      {
        "package": "github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4",
        "options": {
          "includeDefaults": true,
          "targets": {
            "studio": { "url": "http://192.168.1.10:1234/v1", "kind": "lmstudio" }
          }
        }
      }
    ]
  }
  ```

- **Refreshing:** the plugin probes again every minute and whenever a target is added or removed, so you don't need to restart OpenCode to see newly loaded models. Remembered llama-swap context sizes for anonymous targets are kept in the plugin's own storage instead of `~/.cache`; keyed targets keep them in memory only.

- **Model overrides:** they go under `providers.local.models` (note `providers`), keyed by `<target>/<model>`, and use v2's model fields. OpenCode applies them on top of what the plugin detected:

  ```json
  {
    "providers": {
      "local": {
        "models": {
          "swap/qwen3.6-35b-a3b": {
            "name": "Qwen 3.6 (swap)",
            "limit": { "context": 262144, "output": 32000 },
            "capabilities": { "tools": true, "input": ["text", "image"] }
          }
        }
      }
    }
  }
  ```

  Useful fields are `name`, `limit` (`context`, `input`, `output`), `capabilities` (`tools`, `input`, `output`), `variants` and `disabled`. The v1 fields `modalities`, `tool_call` and `attachment` don't exist in v2.

Each target's key comes from its own config entry or `/connect` connection. A key saved for the `local` provider itself is ignored.

### Migrating from v1 to v2

v2 doesn't read v1's `plugin` or `provider` config keys, so after upgrading the `local` provider shows no models until you move your settings. Your old config stays in the file; v2 just ignores it.

1. Rename `plugin` to `plugins` and turn the plugin's entry into an object.
2. Move everything under `provider.local.options` (`targets`, `includeDefaults`, `apiKey`) into that entry's `options`.
3. Move model overrides from `provider.local.models` to `providers.local.models` and switch them to v2's fields (see above).

v1:

```json
{
  "plugin": ["/absolute/path/to/node_modules/@curatedcoding/opencode-local-provider"],
  "provider": {
    "local": {
      "options": {
        "targets": {
          "swap": {
            "url": "https://llama-swap.example.com/v1",
            "kind": "llamaswap",
            "apiKey": "{env:LLAMA_SWAP_API_KEY}",
            "includeUnloaded": true
          }
        }
      }
    }
  }
}
```

v2:

```json
{
  "plugins": [
    {
      "package": "github:CuratedCoding/opencode-local-provider#v0.3.1-curated.4",
      "options": {
        "targets": {
          "swap": {
            "url": "https://llama-swap.example.com/v1",
            "kind": "llamaswap",
            "apiKey": "{env:LLAMA_SWAP_API_KEY}",
            "includeUnloaded": true
          }
        }
      }
    }
  ]
}
```

Instead of editing config, you can also add each server again with `/connect` → **Local LLM Servers** → **Add Custom Target**.

If chats fail with `Missing auth credential: apiKey`, update the plugin to 0.3.1 or later. v1's **Add Custom Target** saved an empty key for the `local` provider, v2 copies it over on upgrade, and earlier versions of the plugin let it replace every target's key.

## How Models Appear

Models are discovered dynamically from each configured target. By default, only **loaded** models are listed. Set `includeUnloaded: true` to list a server's available inventory (llama-swap, LM Studio, Ollama, oMLX) without loading anything.

To avoid collisions, model IDs are prefixed with the target ID:

- `ollama/llama3.2`
- `studio/qwen2.5-coder`

Each generated model keeps its own target URL and API key internally, so requests go to the correct backend.

Models that don't chat in text, such as speech-to-text, rerankers, or embeddings, are skipped when the server's listing says so.

## Context Size and Model Settings

OpenCode compacts a conversation once it nears the model's context size, so each model needs the right one. The plugin uses the first of these that it finds:

1. Settings for the model in your OpenCode config (see below)
2. What the running server reports: llama.cpp, a llama-swap model that is currently loaded, LM Studio's `loaded_context_length`, or Ollama's `/api/ps` context
3. The server's `/v1/models` listing (`context_length`, `context_window`, `max_model_len`, `max_context_length` or `meta.n_ctx`)
4. What a llama-swap model reported the last time it was loaded during this plugin session. Anonymous targets also use `~/.cache/opencode-local-provider/models.json` (v1) or plugin storage (v2); targets with an API key keep these values in memory only and do not use a prior-session cache
5. 32,768 tokens

The output limit is a quarter of the context, capped at 32,000 tokens. Sizes are read when OpenCode starts, so restart it to pick up changes.

LM Studio and Ollama can list downloaded models with `includeUnloaded: true`, and LM Studio downloaded models use `max_context_length` until they are loaded. Listing never loads a model; on-demand loading during chat still needs LM Studio's JIT server setting enabled. Ollama does not report a measured context for unloaded models, so they use the default above. Ollama metadata is fetched four models at a time; a very large installed library can take several seconds to list.

### llama-swap servers

llama-swap only reports a model's context size while the model is loaded. To advertise every model's size, the server admin can add a `capabilities` block to each model in the llama-swap config (v225 or later). The listing then includes the context size, tool support and input types:

```yaml
models:
  qwen3.6-35b-a3b:
    cmd: llama-server --port ${PORT} -m /models/Qwen3.6-35B-A3B.gguf --mmproj /models/mmproj.gguf -c 262144
    capabilities:
      context: 262144 # the -c value from cmd
      tools: true
      in: [text, image] # image only when cmd loads an --mmproj
      out: [text]
  whisper:
    cmd: whisper-server --port ${PORT} -m /models/ggml-large-v3.bin
    capabilities:
      in: [audio] # not a chat model, so the plugin skips it
      out: [text]
```

Set `context` to the `-c` value in `cmd`. Without `-c`, llama-server chooses the size when it loads the model, and may reduce it to fit in memory.

Capability memory for a llama-swap model is scoped to its target and effective key. Anonymous targets may use the on-disk/plugin cache across sessions; authenticated targets never write it, so a keyed model cannot inherit another authenticated target's capabilities at the same URL, and the first unloaded listing after a restart falls back to the listing or default values.

### Overriding a model

Settings under `provider.local.models`, keyed by `<target>/<model>`, replace what the plugin detected (v1 format; for v2 see [OpenCode v2](#opencode-v2)):

```json
{
  "provider": {
    "local": {
      "models": {
        "swap/qwen3.6-35b-a3b": {
          "limit": { "context": 262144, "output": 32000 },
          "modalities": { "input": ["text", "image"] }
        }
      }
    }
  }
}
```

This works for any OpenCode model field, such as `name`, `limit`, `modalities`, `attachment`, `tool_call`, `reasoning`, `options` or `variants`. OpenCode requires both `context` and `output` when `limit` is set.

### Reasoning and effort (OpenCode v2)

Where a server explicitly reports supported reasoning efforts, the plugin exposes those choices as model variants. Supported discovery sources include newer llama-swap and llama.cpp catalogs, Ollama's `/api/show` thinking metadata, oMLX reasoning levels, LM Studio's native v1 model catalog, MLX-VLM's loaded-model listing and OpenAI-compatible listings that advertise an effort list. Exo's explicitly advertised thinking toggle and oMLX's on/off controls use the backend's boolean `enable_thinking` request field. Select the desired variant in OpenCode's model picker or append `#<variant>` to the model reference. Selecting the default leaves the model engine's reasoning settings in effect.

Many engines, including direct vLLM servers, do not include an effort list in their model inventory. Reasoning support alone does not establish which levels are available. You can define the variants explicitly in `providers.local.models`, using the exact levels supported by your engine and model. For example:

```json
{
  "providers": {
    "local": {
      "models": {
        "test-target/test-model": {
          "variants": [
            { "id": "low", "settings": { "reasoningEffort": "low" } },
            { "id": "high", "settings": { "reasoningEffort": "high" } }
          ]
        }
      }
    }
  }
}
```

OpenCode sends `settings.reasoningEffort` as `reasoning_effort` in the OpenAI-compatible chat request. For engines that require an additional request field, add `body` to the variant. For example, a vLLM model whose chat template supports a thinking toggle may use:

```json
{
  "id": "off",
  "settings": { "reasoningEffort": "none" },
  "body": { "chat_template_kwargs": { "enable_thinking": false } }
}
```

The required fields depend on the engine version and model template. Reasoning token budgets are separate controls and must use the engine's documented request fields. The plugin leaves reasoning response-field handling to OpenCode; a model that requires a particular field can set `compatibility.reasoningField` explicitly. For engines and versions without discovered effort levels, use explicit per-model variants. LM Studio and MLX-VLM retain their existing inventory when their optional reasoning metadata is unavailable. See [OpenCode model settings](https://opencode.ai/docs/models/), [vLLM reasoning outputs](https://docs.vllm.ai/en/stable/features/reasoning_outputs/), [Ollama thinking controls](https://docs.ollama.com/capabilities/thinking) and [LM Studio's model-list API](https://lmstudio.ai/docs/developer/rest/list).

On OpenCode v1, use `provider.local.models.<target>/<model>.reasoning: true` and the v1 `variants` object, for example `"variants": { "high": { "reasoningEffort": "high" } }`. Automatic effort discovery currently populates the v2 variant picker.

## Notes

- Model detection is runtime-based, not static
- If loaded models change in your local server, OpenCode will see the updated list on the next provider refresh
- Built-in default `127.0.0.1` targets are enabled unless you set `includeDefaults` to `false`
- If a custom target cannot be probed, the reason (for example `HTTP 401` for a wrong key) is written to the OpenCode log

## Development

Build the plugin:

```bash
bun run build
```

Run the provider integration suite:

```bash
bun run test:providers
```

Run a single provider suite:

```bash
PROVIDER_SUITE=ollama bun run test:providers
```

Notes:

- The suite starts provider containers for `ollama`, `lmstudio`, `llamacpp`, `vllm`, `exo`, `llamaswap`, `omlx`, and `mlxvlm` from `tests/docker/compose.providers.yml`.
- The Bun test runner talks to each service over the Docker Compose network using each container's internal IP. It does not require publishing ports to the host.
- The first run can be slow because the containers may need to download model assets, LM Studio bootstraps its headless runtime at startup, and Exo warms models to a real ready state before the suite proceeds.
- CI runs the same suite per provider via `.github/workflows/provider-tests.yml`.
- If you change provider models or startup behavior, update `tests/docker/compose.providers.yml` and the Bun orchestration helpers in `tests/docker/` instead of duplicating those details here.

Install it locally in OpenCode with a file path plugin entry, for example:

```bash
opencode plugin $PWD
```

## License

The plugin is distributed under the [MIT License](LICENSE).
