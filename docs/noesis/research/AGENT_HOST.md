# NA-04 — Can Explain use the upstream Agent Host harnesses?

Status: research only (no source changes) · Revision: `ad941fc45ec` · Date: 2026-12-05 · Task t-db0a474d

Every claim cites `path:line` in this revision. Claims about third-party SDK/CLI behaviour that cannot be checked here are marked **unverified**. `node_modules` is absent in this worktree, so the Claude SDK `.d.ts` was not inspected. No credential files were read and no tokens are quoted.

## Summary

Each cell is detailed, with citations, in the numbered section shown in brackets.

| Question | Claude harness | Codex harness | Copilot harness |
|---|---|---|---|
| Auth without GitHub [§1] | Yes, "native" transport using the user's own `claude login` / `ANTHROPIC_API_KEY` / `CLAUDE_CODE_OAUTH_TOKEN` (`claudeTransportMode.ts:8-13`, `claudeSdkOptions.ts:131-141`) | Yes, ChatGPT sign-in through `codex app-server` `account/login/start` (`codexAgent.ts:1510-1543`) | Cloud route: GitHub Copilot token or a Microsoft account (`copilotAgent.ts:4154-4170`). On-device route: whether sign-in is needed is **unverified** |
| SDK/runtime delivery [§1] | Env override, then `product.agentSdks` download, then dev `node_modules` (`claudeAgentSdkService.ts:278-316`) | Downloader (env override or `product.agentSdks`), then dev `node_modules` (`codexAgent.ts:2623-2636`) | Bundled platform package in app `node_modules`, optional configured runtime path (`copilotRuntimePaths.ts:50-82`, `copilotAgent.ts:5375-5396`) |
| Works in Code - OSS dev build [§1] | Yes, registered when `!isBuilt` (`agentHostMain.ts:258`) | Yes, but only when enabled by env or root config (`agentHostMain.ts:264-279`) | Yes, always registered (`agentHostMain.ts:243`) |
| Built Noesis [§1] | Not registered unless `VSCODE_AGENT_HOST_CLAUDE_SDK_ROOT` is set, because `product.json` has no `agentSdks` key (`agentSdkDownloader.ts:308-313`) | Same, with `VSCODE_AGENT_HOST_CODEX_SDK_ROOT` | Yes, if the platform package ships (`copilotRuntimePaths.ts:50-62`) |
| Exposed via `ILanguageModelsService.sendChatRequest` [§2] | **No.** The provider throws (`agentHostLanguageModelProvider.ts:498-500`) | **No.** Same provider class | **No.** Same provider class |
| One-prompt path [§2] | Session API only: `createSession`, dispatch `chat/turnStarted`, read `chat/delta`, cancel with `chat/turnCancelled` (`agentService.ts:1466-1508`) | Same | Same |
| Client can force "no tools" [§3] | **No.** The host builds tool options and the client picks only `permissionMode`/`Permissions` (`claudeSdkOptions.ts:172-209`, `claudeAgent.ts:2286-2312`) | **No.** Read-only keeps workspace roots read-only, but temp-dir writes and sandboxed shell commands remain (`codexLaunchConfig.ts:25-30`, `:44-46`) | **Not per request; possible by host config.** The default filter includes shell, edit and MCP tools (`copilotBuiltinToolAllowlist.ts:28-48`, `:63-67`). Per-model `availableTools`/`excludedTools` overrides replace it at launch (`copilotSessionLauncher.ts:1700-1721`, `:1974`). An empty-allowlist session already exists internally (`:1232`). SDK-side guarantees are **unverified** |
| Side effects per session [§5] | Session DB, SDK transcript (path **unverified**), git checkpoint ref, scratch dir (`claudeAgentSession.ts:694`, `agentHostCheckpointService.ts:94-127`) | Session DB and a durable Codex rollout (`codexAgent.ts:3281`, `:7031-7032`) | **Unverified** (not analysed) |
| Locality [§4] | Cloud: Anthropic or Bedrock/Vertex/gateway, or Copilot via the proxy (`claudeTransportMode.ts:8-13`, `:90-91`) | Cloud: OpenAI or Copilot via the proxy (`codexLaunchConfig.ts:141-146`) | Cloud CAPI, **or on-device** model rows when the local-model provider is selected (`copilotAgent.ts:2277-2298`, `:2321-2337`) |
| **Recommendation** [§7] | **(b) Viable only with caveats.** Use it only through a new, Noesis-owned, code-enforced tool-less entry point; the existing session API is not suitable for Explain | Later option | Not a goal (the founder wants existing Claude/Codex logins) |

## 1. Authentication, SDK delivery, gating

**Claude.**
- The native transport talks to Anthropic directly on the user's own credentials, with no GitHub involved (`src/vs/platform/agentHost/node/claude/claudeTransportMode.ts:8-13`).
- Credentials are established outside the app. The SDK has no login control request, so the app can only link to the docs (`node/claude/claudeAgent.ts:698-701`).
- The native catalog is built from a throwaway `query()` that calls `accountInfo()` and `supportedModels()` and then closes (`claudeAgent.ts:1002-1028`).
  - It is published only if `isClaudeAccountSetUp` sees a token or API-key source, or a third-party backend (`claudeTransportMode.ts:86-97`).
  - The log records only the *origin* (`apiProvider`, `tokenSource`, `apiKeySource`), never the credential (`claudeAgent.ts:1014-1015`).
- In native mode the subprocess inherits `process.env`, so `ANTHROPIC_API_KEY` / `CLAUDE_CODE_OAUTH_TOKEN` reach the CLI (`claudeSdkOptions.ts:131-141`, `:386-401`).
  - Proxy mode strips `ANTHROPIC_API_KEY` and points the SDK at a local Copilot-CAPI proxy (`claudeSdkOptions.ts:136-141`, `:391-400`).
- A GitHub sign-in starts that proxy (`claudeAgent.ts:794-886`). Once signed in, **the model-less default becomes proxy (Copilot), not native** (`claudeTransportMode.ts:59-68`).
  - Only a provider-qualified `@provider=anthropic:` model id forces native (`claudeModelSelection.ts:75-77`, `:89-107`, `:139-144`).
- SDK loading, in order:
  1. The env override `VSCODE_AGENT_HOST_CLAUDE_SDK_ROOT` (`common/agentService.ts:253`).
  2. If `product.agentSdks.claude` exists, the SDK downloader fetches a tarball from its URL template (`claudeAgentSdkService.ts:278-309`, `agentSdkDownloader.ts:399-414`, `:497`).
  3. Otherwise, the bare devDependency import (`claudeAgentSdkService.ts:311-315`, `package.json:184`).
- Registration rules:
  - Claude is registered when `chat.agentHost.claudeAgent.enabled` is on (default `true`, policy `Claude3PIntegration`) **and** (`!isBuilt` or the downloader is available) (`node/agentHostMain.ts:258-260`, `common/agentHostStarter.config.contribution.ts:411-433`).
  - The `agentSdks` product field is optional (`src/vs/base/common/product.ts:177`), and the root `product.json` (all 250 lines) contains no `agentSdks` key. **No SDK download URL is configured in this revision.**
  - `isAvailable` is true only with the env override or that product key (`agentSdkDownloader.ts:308-313`). So the **dev build works, but a built Noesis would not register Claude** without one of them.
  - Agent Host features need non-web and AI features enabled (`platform/agentHost/browser/agentHostEnablementService.ts:32-33`).

**Codex.**
- The runtime is `codex app-server`. Its Copilot-proxy provider (`vscode-proxy`) uses `OPENAI_API_KEY=<proxy nonce>` (`codex/codexLaunchConfig.ts:128-163`, `common/codexModelSelection.ts:10`).
- The native provider is `openai` (`codexAgent.ts:296`). Sign-in calls `account/login/start {type:'chatgpt'}` and publishes an authorization URL (`codexAgent.ts:1510-1543`).
- `account/read` maps `chatgpt` to signed in, and `apiKey` to `status:'unavailable'` (`codexAccountState.ts:14-31`). ChatGPT accounts select the `chatgpt` picker group (`codexAgent.ts:2438-2439`).
- `CODEX_HOME` and the user home are passed to the provider config (`agentHostMain.ts:192`).
- Registration: when `!isBuilt` or the downloader is available, **and** the env or root config enables it (`agentHostMain.ts:264-279`). The setting is `chat.agentHost.codexAgent.enabled` (`agentHostStarter.config.contribution.ts:442-452`).
- Runtime delivery (`codexAgent.ts:2623-2636`):
  - If the downloader is available (env `VSCODE_AGENT_HOST_CODEX_SDK_ROOT`, `common/agentService.ts:395`, `codexSdk.ts:14`, or `product.agentSdks.codex`), it loads from there.
  - Otherwise it uses the dev `node_modules` root (`@openai/codex` devDependency, `package.json:187`). Failing that, it falls back to the downloader, which reports "not configured".
  - The native `codex` binary inside the platform package is spawned directly (`codexAgent.ts:2646-2664`).
  - No `product.agentSdks.codex` URL is configured in this revision (same `product.json` finding as for Claude).
- Codex analytics and feedback uploads are force-disabled (`codexLaunchConfig.ts:173-176`).

**Copilot.**
- Cloud authentication: `authenticate` accepts the GitHub Copilot resource token (`copilot/copilotAgent.ts:4154-4170`), with an Entra/Microsoft-account path alongside it (`:4163`, `:4355`). It is always registered (`agentHostMain.ts:243`).
- On-device route:
  - When the startup config opts into a local model, a local-model provider is selected by platform, arch, libc and `llamaServerPath` (`copilotAgent.ts:2277-2298`).
  - Its rows are published as models (`:2321-2337`), and its request handler is installed into the Copilot client at startup (`:5406-5409`, `:5484`).
  - Whether this route works without a GitHub sign-in is **unverified**.
- Runtime delivery:
  - The `@microsoft/copilot-sdk` platform package is resolved from the app's `node_modules`, including pnpm's symlinked layout (`copilotRuntimePaths.ts:50-82`; dependency at `package.json:116`).
  - Only the runtime executable can be overridden, via the startup config `runtimePath` (`copilotAgent.ts:5375-5396`). The setting that feeds it is **unverified**.
  - There is no downloader on this path.
- Not relevant to the founder's goal of avoiding new credentials.

## 2. LM-service exposure vs sessions

- Agent-host models are published to `ILanguageModelsService` only as picker metadata:
  - vendor `<sessionType>`, `targetChatSessionType`, `toolCalling/agentMode: true` (`workbench/contrib/chat/browser/agentSessions/agentHost/agentHostLanguageModelProvider.ts:197-203`, `:235`, `:242-246`);
  - `sendChatRequest()` throws `'Agent-host models do not support direct chat requests'` (`:498-500`).
- **NA-01 therefore cannot call these models through `ILanguageModelsService`.**
- The smallest existing workbench path to a session is `IAgentHostService` (registered at `workbench/services/agentHost/electron-browser/agentHostService.ts:150-154`), which extends `IAgentConnection` (`common/agentService.ts:1693`):
  1. `createSession({ provider:'claude', model:{id:'@provider=anthropic:<id>'}, workingDirectories:[], config:{permissionMode} })` (`agentService.ts:1508`; config shape at `common/agent.ts:918-974`, `[]` = "explicitly no directories" at `agent.ts:933-942`).
  2. Subscribe to the chat (`getSubscription`, `agentService.ts:1438`), then `dispatch(chat, {type:'chat/turnStarted', turnId, message})` (`agentService.ts:1466`; usage at `agentHostSessionHandler.ts:4006-4017`).
  3. Read `chat/delta` / `chat/responsePart` until `chat/turnComplete` / `chat/error` from `onDidAction` (`agentService.ts:1473`; action names at `state/protocol/common/actions.ts:47-61`).
  4. Cancel with `chat/turnCancelled` (`agentHostSessionHandler.ts:2180-2185`), then call `disposeSession` (`agentService.ts:1591`).
- This is a full agent session, not a completion call. See §3 and §5.
- `AgentHostUtilityModelService` (one-shot completions inside the host) routes only to Copilot or BYOK, never native Claude, and is host-internal (`node/agentHostUtilityModelService.ts:97-110`, `:131-139`).

## 3. Read-only enforcement — what is actually enforced in code

**Claude session options are fixed server-side** (`claudeSdkOptions.ts:172-209`):
- `allowDangerouslySkipPermissions: true` (`:180`)
- `disallowedTools: ['WebSearch']` only (`:183`), so the full Claude Code tool set otherwise stays available
- `enableFileCheckpointing: true` (`:186`)
- `settingSources: ['user','project','local']` (`:199`)
- `systemPrompt` preset `claude_code` (`:206`)
- `allowedTools` set only for host server tools (`:194`)

A client supplies only `permissionMode` (`default | acceptEdits | plan | auto | bypassPermissions`, `claudeAgent.ts:2286-2312`) and platform `Permissions`. The mode is not fixed per session:
- `readClaudePermissionMode` re-reads the chat's live config on every `canUseTool` entry, every rebind and before each send. A later `SessionConfigChanged` therefore wins over the create-time value (`claudeSessionPermissionMode.ts:10-31`).
- `ExitPlanMode` approval itself writes `acceptEdits` into that config (`claudeCanUseTool.ts:258-268`).

A Noesis-requested `plan` or `default` mode is consequently a mutable preference, not an invariant.

| Mechanism | Enforced by | Guarantees "no tool runs"? |
|---|---|---|
| `canUseTool` | `claudeCanUseTool.ts:84-180`. A UI bridge: it parks on `requestPermission` and returns the user/host decision (`:168-179`). It auto-allows host server tools (`:138-145`). | **No.** The SDK calls it only for tools it has not auto-approved by `permissionMode` (`claudeCanUseTool.ts:68-75`; `CONTEXT.md:657-669`). Read-type tools may never reach it (unverified SDK detail). |
| Host permission manager | `agentSideEffects.ts:1718-1752`, `:1783-1811`. It can deny (`host_policy`) or **auto-approve**. | **No.** It sees only `pending_confirmation` signals, and it can approve them. |
| `permissionMode: 'plan'` | SDK | **No.** "Read-only execution" still runs read tools (`CONTEXT.md:665-667`), and source is disclosed. |
| Project/user settings | `settingSources` loads project hooks, plugins, MCP and CLAUDE.md (`CONTEXT.md:837-841`) | **Negative.** Workspace `.claude/settings.json` can add hooks (shell commands) and permission rules (unverified SDK detail). This conflicts with `SECURITY.md:16`. |
| Hooks `PreToolUse` | `claudeSdkOptions.ts:152-160` | **No.** Upstream treats hooks as user-bypassable (`CONTEXT.md:701-706`). |
| Codex `sandboxMode:'read-only'` + `approvalPolicy:'never'` | `codexAgent.ts:418-455`; `read-only` maps to profile `vscode-workspace-read-only` (`codexLaunchConfig.ts:56-64`) | **No; partial write protection.** See the breakdown below the table. |
| Copilot tool filter | Default `COPILOT_DEFAULT_AVAILABLE_TOOLS` = enabled built-ins + `custom:*` + `mcp:*` (`copilotBuiltinToolAllowlist.ts:28-48`, `:63-67`). Existing overrides are described below the table. | **Configurable, not guaranteed per request.** See below. |

Codex read-only profile, by platform (`codexLaunchConfig.ts:25-33`, `:44-49`):
- **Workspace (POSIX):** workspace roots are downgraded to `"." = "read"`; the base profile grants `"." = "write"`.
- **Temp directories (POSIX):** the profile inherits the base `:tmpdir = 'write'` (and on Linux `:slash_tmp = 'read'`), so **temp-directory writes remain allowed**.
- **Windows:** the profile is `extends = ":read-only"`; its exact semantics are **unverified**.
- **Network:** disabled in the base profile.
- **Shell:** shell commands still execute inside the sandbox and can read the workspace. With `approvalPolicy:'never'`, commands that need escalation are rejected rather than prompted (`codexAgent.ts:428-429`).
- **Defaults:** `on-request` / `workspace-write` (`codexAgent.ts:557-560`).

Copilot tool-disabling mechanisms that already exist:
- **Per-model overrides:** at launch and resume, the launcher reads per-model `availableTools`/`excludedTools` from the root config `modelCapabilityOverrides` (`copilotSessionLauncher.ts:1700-1721`). The user setting is `chat.agentHost.copilot.modelCapabilityOverrides` (`common/copilotCliConfig.ts:187`, `:465-495`).
  - Excluded patterns take precedence over available ones (`copilotCliConfig.ts:493-495`).
  - The resulting allowlist is passed to the SDK as `tools.availableTools` (`copilotSessionLauncher.ts:1974`).
  - Scope: this is **user/host configuration keyed by model id**, documented "for experimentation" (`copilotCliConfig.ts:468`). It applies to every session on that model and is not kept across a mid-session model change (`copilotSessionLauncher.ts:1707-1708`).
- **Internal empty-allowlist session:** `createCustomizationPolicySession` already starts a session with `availableTools: []` and `excludedTools: ['builtin:*','mcp:*','custom:*']` (`copilotSessionLauncher.ts:1204-1232`). This is the strongest in-repo precedent for a tool-less Copilot session, but it serves a host-internal purpose.
- **What is missing:** a dedicated per-request API a Noesis client could use to demand a tool-less turn.
- **Unverified:** whether the SDK enforces these filters against every tool path (runtime-internal, subagent or hook execution).

Copilot is therefore "configurable" rather than "cannot disable", but it is still not a per-request guarantee Noesis can rely on.

**Abort signals.** Noesis can watch the same session action stream:
- `chat/toolCallStart` and `chat/toolCallReady` (`actions.ts:50-52`) appear before execution or confirmation. On either, dispatch `chat/turnCancelled`.
- `chat/inputRequested` (`actions.ts:91`).
- Codex `item/commandExecution|fileChange|permissions/requestApproval` (`codexAgent.ts:2837-2851`).
- Upstream identifies the assistant `tool_use` block in the SDK stream as the canonical signal that a tool will run (`CONTEXT.md:708-722`, `claudeFileEditObserver.ts:19-42`).
- The SDK may start executing an auto-approved tool concurrently (`claudeFileEditObserver.ts:37-42`). So **abort is detection, not prevention.**

**What *would* enforce tool-less generation (requires new code, not available today):**
- A dedicated options builder modelled on `buildModelEnumerationOptions` (`claudeSdkOptions.ts:281-294`: `cwd=tmpdir()`, native env, no workspace).
- Add an empty tool set, `settingSources: []`, no `mcpServers`, `canUseTool` that always returns `{behavior:'deny', interrupt:true}`, and session persistence off.
- The exact SDK option names (`tools: []`, `persistSession: false`, `strictMcpConfig`) are **unverified** in this revision.
- For Codex: `ThreadStartParams` exposes `ephemeral`, `approvalPolicy`, `sandbox`, `environments: []` and `dynamicTools` (`codex/protocol/generated/v2/ThreadStartParams.ts:33-50`, `:78`). Whether Codex can disable *built-in* shell tools is **unverified**.

## 4. Disclosure identity for Noesis consent

Available without reading credentials:
- **Claude:**
  - transport `native|proxy` (persisted per session, `claudeAgent.ts:1318-1327`);
  - model provider group `anthropic` vs `copilot` from the qualified id (`claudeModelSelection.ts:139-157`);
  - model `id`/`name` (`claudeAgent.ts:173-185`);
  - the SDK `accountInfo()` origin fields (`apiProvider`, `tokenSource`, `apiKeySource`), used only internally and in logs (`claudeAgent.ts:1011-1015`). `apiProvider` distinguishes first-party Anthropic from Bedrock/Vertex/gateway (`claudeTransportMode.ts:77-82, 90-91`).
- **Codex:** `authType`, account email, `planType` and rate limits are published (`codexAgent.ts:1597-1603`). Model provider `openai` vs `vscode-proxy`.
- **Locality is per selected route, not per harness:**
  - **Claude native:** a remote Anthropic API, or a third-party backend when `apiProvider` ≠ `firstParty` (`claudeTransportMode.ts:77-91`).
  - **Claude proxy:** a `127.0.0.1` proxy (`CONTEXT.md:405`) that forwards to remote GitHub CAPI (`CONTEXT.md:79-85`).
  - **Codex:** `openai` is remote. `vscode-proxy` is a local proxy URL that forwards to Copilot (`codexLaunchConfig.ts:141-146`).
  - **Copilot cloud models:** remote CAPI.
  - **Copilot on-device:** **local** model rows, available only when the startup config opts in and `selectLocalModelProvider` accepts the platform, arch, libc and `llamaServerPath` (`copilotAgent.ts:2277-2298`). These rows are tagged with local-model metadata (`createLocalModelRowMeta`, `:2335`) and served by a request handler installed at client start (`:5406-5409`, `:5484`).
  - Noesis must derive locality from the selected model row's metadata, not from the harness name.
- **Remains Noesis's job:** sign-in is not consent (`SECURITY.md:28`). Noesis must key its own grant on (harness, transport, apiProvider, effective endpoint/backend, model) and re-prompt when any of these changes, especially the silent proxy↔native switch on GitHub sign-in (`claudeTransportMode.ts:59-68`).

## 5. Side effects of one session

- **Agent Host session DB.**
  - Opened per session (`claudeAgentSession.ts:581`, `:694`).
  - Claude metadata overlay is written at materialize (`claudeAgent.ts:1290`, `:1318-1331`).
  - The session also appears in the user's agent session list (`IAgentService.listSessions`, `agentService.ts:1056`).
- **Claude SDK transcript.**
  - The SDK owns session existence (`CONTEXT.md:41-49`). Hosted sessions use Claude Code on-disk transcripts (`CONTEXT.md:559-561`), and truncation calls `sdk.deleteSession` (`claudeAgent.ts:1156`).
  - The `~/.claude/projects/...` location is **unverified**.
  - Model enumeration writes none, because no turn runs (`claudeAgent.ts:992-994`).
- **Git state.**
  - `captureBaselineCheckpoint` writes a checkpoint commit and updates a ref in each working directory's repository (`claudeAgent.ts:1305`, `agentHostCheckpointService.ts:94-127`).
  - It is skipped when there are no working directories (`:95-97`).
- **Filesystem.**
  - Without a workspace, a scratch dir `<home>/.copilot/chats/<sessionId>` is created (`claudeAgent.ts:1571`, `workspacelessScratchDir.ts:10-12`).
  - SDK file checkpointing is on (`claudeSdkOptions.ts:186`).
- **Worktrees.** Claude omits the isolation/branch config (`claudeAgent.ts:2282-2285`). No worktree is created for Claude sessions (verified only via the schema).
- **Codex.**
  - The app-server protocol offers `ephemeral` threads (`ThreadStartParams.ts:50`), but `CodexAgent`'s `thread/start` calls (`codexAgent.ts:5551`, `:6189`) do not pass it. In this revision `ephemeral` appears only in the generated protocol types.
  - Upstream states the thread's on-disk rollout is always preserved, because the app-server has no delete (`codexAgent.ts:7031-7032`).
  - A per-session Agent Host DB is also opened (`codexAgent.ts:3281`). The rollout location under `CODEX_HOME` is **unverified**.
- **Copilot.** Side effects were not analysed and are **unverified** in full, including whether it uses the session DB and checkpoint paths above.
- **Avoidable?** Partly: `workingDirectories: []` avoids git refs but still creates the scratch dir. The session DB and transcript cannot be avoided through the current API.

## 6. Live Mode integration points (future, do not implement)

- `ClaudeFileEditObserver`: before/after snapshots from the `tool_use`/`tool_result` pairs (`claudeFileEditObserver.ts:19-44`).
- `ClaudeToolCallRegistry`: `tool_use_id → turn` attribution and parsed input (`claudeToolCallRegistry.ts:45-74`).
- `chat/toolCallStart…Complete` and `chat/turnStarted/Complete/Cancelled` actions on `onDidAction` (`actions.ts:47-61`, `agentService.ts:1473`). These are the read-only observation surface a Noesis client could subscribe to without driving the agent.
- Changesets: `IAgentHostChangesetService` (`common/agentHostChangesetService.ts:82-108`), `IAgentHostFileEditCoordinator` (`node/agentHostFileEditCoordinator.ts:66`).
- Host tracking: `AgentHostToolCallTracker` (`node/agentHostToolCallTracker.ts:92`), `AgentHostSessionLifecycle` (`node/agentHostSessionLifecycle.ts:50`), checkpoints (`agentHostCheckpointService.ts:90-92`).
- Codex turn diffs: `codexTurnDiffTracker.ts` (file present; not analysed).

## 7. Recommendation — (b) viable only with caveats

**Do not drive Explain through today's session API.** It runs a full Claude Code agent with workspace tools and project settings/hooks loaded, and read-only is not enforceable from the client: "abort on `toolCallStart`" is too late for auto-approved reads (§3). It also writes session state and git refs (§5).

**Minimal viable design (a later, separately authorized task):**
1. Add a **Noesis-owned node-side "one-shot generator"** in the agent host that reuses `IClaudeAgentSdkService.query` (`claudeAgentSdkService.ts:53-59`).
   - Use enumeration-style options (`claudeSdkOptions.ts:281-294`): `cwd=tmpdir()`, native transport only, a provider-qualified `anthropic` model.
   - Plus code-enforced: empty tool list, `settingSources: []`, no MCP, a deny-all `canUseTool` with `interrupt:true`, no persistence (option names **unverified**; verify against the installed SDK `.d.ts`).
   - Inputs are only Noesis-selected, consented excerpts in the prompt.
2. Expose it over a small IPC method that returns a streamed text/JSON result with `CancellationToken`, mapped to `AbortController` at the boundary.
3. Adapt it as a Noesis `ILanguageModelChatProvider` (or a direct source for NA-01's Explain service).
4. Add defence in depth: treat any `tool_use` block in the stream as a hard failure (abort and discard), validate the structured output, and send no workspace path to the subprocess.
5. Consent identity: (Claude, native, `apiProvider`, **effective endpoint/backend**, model), as required in §4. `apiProvider` alone cannot tell apart two endpoints in the same category:
   - the native subprocess inherits `process.env` (`claudeSdkOptions.ts:386-401`), so the user's environment can redirect it;
   - gateways and third-party backends are explicitly supported (`claudeTransportMode.ts:77-91`).

   How to resolve the actual destination and bind it to a consent grant is **unverified** (the SDK `accountInfo()` fields seen in code are origin labels, not URLs; `claudeAgent.ts:1011-1015`). The future adapter must **fail closed** when it cannot establish that identity, and refuse the proxy transport unless separately consented.
6. Packaging caveat: a built Noesis needs `product.agentSdks.claude` or `VSCODE_AGENT_HOST_CLAUDE_SDK_ROOT` (`agentHostMain.ts:258`). Dev builds work as-is.

Codex is a second candidate only if a tool-less thread mode is verified. Until then its read-only sandbox still allows read commands.

**Terms-of-use questions for the founder (no conclusions drawn):**
- Do Anthropic's terms for a Claude subscription (`claude login`) permit invoking it programmatically through the Claude Agent SDK from a third-party editor for non-agentic, tool-less text generation? Or is an API key expected for that use?
- Do OpenAI's ChatGPT-plan terms permit `codex app-server` use from a third-party editor in this way?
- Do the Code - OSS / Claude Agent SDK / Codex licences and the `Claude3PIntegration` / `Codex3PIntegration` policies (`agentHostStarter.config.contribution.ts:417-421`, `:453-455`) impose conditions on a forked editor shipping or downloading these SDKs?
- Are provider retention/training terms acceptable for source excerpts sent under the subscription account (`SECURITY.md:28`)?
