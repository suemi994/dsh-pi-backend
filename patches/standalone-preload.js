import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundledSuggestionsReady, noteSuggestionHook } from '../prompt-suggestions.js';

const standalonePreloadKey = Symbol.for('dsh-pi-backend.standalone-preload');
globalThis[standalonePreloadKey] = true;

const { patchSuggestions } = await import('./pi-suggestions-preload.js');

const hostPatchGroups = [
    {
        name: 'ui-policy',
        match: (path, source) => path.startsWith('chunks/') && source.includes('// src/adapter/channel/ui-policy.ts'),
        edits: [
            [
                '  "sessionRef",\n  "backendCapabilities",',
                '  "sessionRef",\n  "infoStatus",\n  "backendCapabilities",',
            ],
        ],
    },
    {
        name: 'info-panel',
        match: (path, source) => path.startsWith('chunks/') && source.includes('// src/components/sidePanel/InfoPanel.tsx'),
        edits: [
            [
                '  const used = contextUsedOf(channel);',
                [
                    '  const occupancy = channelContextOccupancy(channel);',
                    '  const used = occupancy?.usedTokens;',
                    '  const contextWindow = occupancy?.contextWindow ?? channel.contextWindow;',
                ].join('\n'),
            ],
            [
                [
                    '  const contextText = formatContextUsage(used, channel.contextWindow, true);',
                    '  const contextPct = used !== void 0 && channel.contextWindow !== void 0 && channel.contextWindow > 0 ? used / channel.contextWindow * 100 : void 0;',
                ].join('\n'),
                [
                    '  const contextText = formatContextUsage(used, contextWindow, true);',
                    '  const contextPct = used !== void 0 && contextWindow !== void 0 && contextWindow > 0 ? used / contextWindow * 100 : void 0;',
                ].join('\n'),
            ],
            [
                /return \/\* @__PURE__ \*\/ (jsx\d*)\(ThemedBox_default, \{ flexDirection: "column", paddingLeft: 1, paddingRight: 1, width, flexShrink: 0, children: \/\* @__PURE__ \*\/ (jsxs\d*)\(ScrollBox_default, \{ ref: scrollRef, flexDirection: "column", maxHeight: Math\.max\(3, height\), flexGrow: 1, children: \[\n    \/\* @__PURE__ \*\/ \2\(Section, \{ title: t\("info-section-session"\),/g,
                (match, jsxFn) => match.replace(
                    'children: [\n',
                    `children: [\n    channel.infoStatus?.map(([key, text]) => /* @__PURE__ */ ${jsxFn}(ThemedText, { children: text }, key)),\n`,
                ),
            ],
        ],
    },
    {
        name: 'plugin',
        match: path => path === 'dsh-adapter/plugin.js',
        edits: [
            [
                '  let backendCommands = [];\n  let mcpLines;\n  let mcpNames;',
                [
                    '  let backendCommands = [];',
                    '  let localOverrides = [];',
                    '  let unsubscribeInfoStatus;',
                    '  const stopInfoStatus = () => {',
                    '    unsubscribeInfoStatus?.();',
                    '    unsubscribeInfoStatus = void 0;',
                    '  };',
                    '  let mcpLines;',
                    '  let mcpNames;',
                    '  const backendEntry = ({ name, description }) => ({',
                    '    name,',
                    '    description: description ?? "",',
                    '    tag: deps.backendLabel(),',
                    '    skill: true,',
                    '    origin: "backend"',
                    '  });',
                ].join('\n'),
            ],
            [
                [
                    '  const refreshCommandList = () => {',
                    '    const state2 = deps.state();',
                    '    const served = localCommandsFor(state2.backendCapabilities.commands);',
                    '    const local = /* @__PURE__ */ new Set([...LOCAL_COMMANDS.map((command) => command.name), ...served.includes(BACKEND_GOAL_COMMAND) ? [BACKEND_GOAL_COMMAND.name] : []]);',
                    '    state2.commandList = backendCommands.length === 0 ? served : [...served, ...backendCommands.filter((command) => !local.has(command.name.toLowerCase()))];',
                    '  };',
                    '  const loadBackendCommands = (session, current) => {',
                    '    const commands = session.capabilities.commands;',
                    '    if (commands === void 0) return;',
                    '    void commands.list().then((list) => {',
                    '      if (!current()) return;',
                    '      backendCommands = list.map((command) => ({',
                    '        name: command.name,',
                    '        description: command.description ?? "",',
                    '        tag: deps.backendLabel(),',
                    '        skill: true,',
                    '        origin: "backend"',
                    '      }));',
                    '      refreshCommandList();',
                    '      deps.state().emit();',
                    '    }).catch(debugFailure("backend commands"));',
                    '  };',
                ].join('\n'),
                [
                    '  const refreshCommandList = () => {',
                    '    const state2 = deps.state();',
                    '    const served = localCommandsFor(state2.backendCapabilities.commands);',
                    '    if (localOverrides.length === 0 && backendCommands.length === 0) {',
                    '      state2.commandList = served;',
                    '      return;',
                    '    }',
                    '    const overrides = new Map(localOverrides.map((command) => [command.name, command]));',
                    '    const local = /* @__PURE__ */ new Set([...LOCAL_COMMANDS.map((command) => command.name), ...served.includes(BACKEND_GOAL_COMMAND) ? [BACKEND_GOAL_COMMAND.name] : []]);',
                    '    const merged = served.map((command) => overrides.get(command.name) ?? command);',
                    '    const servedNames = new Set(served.map((command) => command.name));',
                    '    merged.push(...localOverrides.filter((command) => !servedNames.has(command.name)));',
                    '    const available = backendCommands.filter((command) => !local.has(command.name.toLowerCase()) && !overrides.has(command.name.toLowerCase()));',
                    '    const availableNames = new Set([...overrides.keys(), ...available.map((command) => command.name)]);',
                    '    merged.push(...available.filter((command) => !availableNames.has(command.aliasFor)).map(backendEntry));',
                    '    state2.commandList = merged;',
                    '  };',
                    '  const loadBackendCommands = (session, current) => {',
                    '    const commands = session.capabilities.commands;',
                    '    if (commands === void 0) return;',
                    '    void commands.list().then((list) => {',
                    '      if (!current()) return;',
                    '      backendCommands = list;',
                    '      refreshCommandList();',
                    '      deps.state().emit();',
                    '    }).catch(debugFailure("backend commands"));',
                    '  };',
                ].join('\n'),
            ],
            [
                [
                    '  const seed = (session, current) => {',
                    '    backendCommands = [];',
                    '    mcpLines = void 0;',
                    '    mcpNames = void 0;',
                    '    const modes = session.capabilities.modes;',
                ].join('\n'),
                [
                    '  const seed = (session, current) => {',
                    '    stopInfoStatus();',
                    '    unsubscribeInfoStatus = session.capabilities.infoStatus?.subscribe(() => {',
                    '      if (current()) deps.state().emit();',
                    '    });',
                    '    backendCommands = [];',
                    '    localOverrides = (session.capabilities.commands?.localOverrides ?? []).map((command) => ({',
                    '      ...backendEntry(command),',
                    '      backendOverride: true',
                    '    }));',
                    '    mcpLines = void 0;',
                    '    mcpNames = void 0;',
                    '    const modes = session.capabilities.modes;',
                ].join('\n'),
            ],
            [
                '    mcpLines = void 0;\n    mcpNames = void 0;\n    refreshCommandList();\n  };',
                '    stopInfoStatus();\n    localOverrides = [];\n    mcpLines = void 0;\n    mcpNames = void 0;\n    refreshCommandList();\n  };',
            ],
            [
                '    refreshCommandList,\n    /** Re-resolve the channel model display now (the /channel switch path). */',
                '    stopInfoStatus,\n    refreshCommandList,\n    /** Re-resolve the channel model display now (the /channel switch path). */',
            ],
            [
                [
                    '    get sessionRef() {',
                    '      const ref = binding.session.ref;',
                    '      return { backendId: ref.backendId, sessionId: ref.sessionId };',
                    '    },',
                ].join('\n'),
                [
                    '    get sessionRef() {',
                    '      const ref = binding.session.ref;',
                    '      return { backendId: ref.backendId, sessionId: ref.sessionId };',
                    '    },',
                    '    get infoStatus() {',
                    '      return binding.session.capabilities.infoStatus?.getSnapshot();',
                    '    },',
                ].join('\n'),
            ],
            [
                '  const controls = createSessionControls({ state: () => state2, backendLabel: () => state2.backendCapabilities.backendLabel });',
                '  const controls = createSessionControls({ state: () => state2, backendLabel: () => state2.backendCapabilities.backendLabel });\n  owner.own(controls.stopInfoStatus);',
            ],
            [
                '  const runCommand = (name, rawInput = "", images = [], onTransition) => {\n    if (refusedAtStartup(name)) return true;',
                '  const runCommand = (name, rawInput = "", images = [], onTransition) => {\n    if (refusedAtStartup(name)) return true;\n    if (channel.commandList.some((command) => command.name === name && command.backendOverride)) return false;',
            ],
        ],
    },
    {
        name: 'i18n',
        match: (path, source) => path.startsWith('chunks/') && source.includes('// src/i18n.ts'),
        edits: [
            [
                /  "supervisor-hint-session-rename": \{[^\n]+\},/g,
                match => `${match}\n  "supervisor-pi-summary": { zh: "\\u4F1A\\u8BDD\\u6458\\u8981", en: "Session summary" },\n  "supervisor-pi-preview": { zh: "\\u6700\\u8FD1\\u6D88\\u606F", en: "Recent message" },`,
            ],
        ],
    },
    {
        name: 'session-supervisor',
        match: (path, source) => path.startsWith('chunks/') && source.includes('// src/screens/SessionSupervisor.tsx'),
        edits: [
            [
                '  const facts = [formatWhen(session.updatedAt, now)];\n  if (session.branch !== void 0) facts.push(session.branch);',
                '  const facts = [formatWhen(session.updatedAt, now)];\n  if (session.branch !== void 0) facts.push(session.branch);\n  if (session.backendId === "pi" && session.description) facts.push(session.description);',
            ],
            [
                '  const workspaceLedger = channel.backendCapabilities?.commands.includes("workspace") ?? true;\n  const dshBackend = backendId === "dsh";',
                '  const workspaceLedger = channel.backendCapabilities?.commands.includes("workspace") ?? true;\n  const dshBackend = backendId === "dsh";\n  const useWorkspaceRegistry = workspaceLedger && backendId !== "pi";',
            ],
            [
                [
                    '    return [...entries, ...[...byCwd.entries()].map(([key, group]) => ({',
                    '      id: `${UNREGISTERED_RAIL_ID}:${key === "" ? "unknown" : key}`,',
                    '      path: group.path === "" ? UNREGISTERED_RAIL_ID : group.path,',
                    '      title: basename(group.path) || t("supervisor-unregistered"),',
                    '      present: true,',
                    '      sessionCount: group.count,',
                    '      from: "unregistered"',
                    '    }))];',
                    '  }, [entries, listedSessions]);',
                ].join('\n'),
                [
                    '    const groups = [...byCwd.entries()];',
                    '    if (backendId === "pi") {',
                    '      const current = groups.findIndex(([, group]) => samePath(group.path, channel.cwd));',
                    '      if (current > 0) groups.unshift(...groups.splice(current, 1));',
                    '    }',
                    '    return [...entries, ...groups.map(([key, group]) => ({',
                    '      id: `${UNREGISTERED_RAIL_ID}:${key === "" ? "unknown" : key}`,',
                    '      path: group.path === "" ? UNREGISTERED_RAIL_ID : group.path,',
                    '      title: basename(group.path) || t("supervisor-unregistered"),',
                    '      present: true,',
                    '      sessionCount: group.count,',
                    '      from: "unregistered"',
                    '    }))];',
                    '  }, [entries, listedSessions, backendId, channel.cwd]);',
                ].join('\n'),
            ],
            [
                '          const registry = typeof channel.listWorkspaceRegistry === "function" && workspaceLedger ? await channel.listWorkspaceRegistry() : [];',
                '          const registry = typeof channel.listWorkspaceRegistry === "function" && useWorkspaceRegistry ? await channel.listWorkspaceRegistry() : [];',
            ],
            [
                '  }, [channel, workspaceLedger, channel.cwd, channel.ready, channel.agentBindingGeneration]);',
                '  }, [channel, useWorkspaceRegistry, channel.cwd, channel.ready, channel.agentBindingGeneration]);',
            ],
            [
                '    if (selectionManual && selectedUnregisteredId !== void 0 && railEntries.some((entry) => entry.id === selectedUnregisteredId)) return;',
                [
                    '    if (selectionManual && selectedUnregisteredId !== void 0) {',
                    '      const index = railEntries.findIndex((entry) => entry.id === selectedUnregisteredId);',
                    '      if (index >= 0) {',
                    '        if (backendId === "pi") setRailFocus(index);',
                    '        return;',
                    '      }',
                    '    }',
                ].join('\n'),
            ],
            [
                '  }, [railEntries, selectedPath, selectedUnregisteredId, selectionManual, channel.cwd]);',
                '  }, [railEntries, selectedPath, selectedUnregisteredId, selectionManual, channel.cwd, backendId]);',
            ],
            [
                /  const \[tab, setTab\] = useState\d*\(DSH_TAB\);/g,
                (match, _offset, fullSource) => {
                    const reactMatches = [...fullSource.matchAll(/const inset = (React\d*)\.useContext\(PageInsetContext\);/g)];
                    if (reactMatches.length !== 1) return null;
                    const reactId = reactMatches[0][1];
                    return [
                        match,
                        '  const piBackend = channel.backendCapabilities?.backendId === "pi";',
                        '  const previewId = tab === DSH_TAB && activePane === "list" && focusedSession?.backendId === "pi" ? focusedSession.id : void 0;',
                        '  const previewUpdatedAt = previewId === void 0 ? void 0 : focusedSession.updatedAt;',
                        `  const [preview, setPreview] = ${reactId}.useState(void 0);`,
                        `  ${reactId}.useEffect(() => {`,
                        '    if (previewId === void 0) return;',
                        '    let current = true;',
                        '    const timer = setTimeout(() => {',
                        '      void channel.previewSession(previewId).then((entries2) => {',
                        '        if (!current) return;',
                        '        const summary = entries2.find((entry) => entry.summary === true);',
                        '        const excerpt = summary ?? entries2.findLast((entry) => entry.role === "assistant") ?? entries2.at(-1);',
                        '        const text = excerpt?.text.replace(/[\\p{Cc}\\s]+/gu, " ").trim();',
                        '        setPreview({ id: previewId, updatedAt: previewUpdatedAt, summary: summary !== void 0, text });',
                        '      }).catch(() => {});',
                        '    }, 120);',
                        '    return () => {',
                        '      current = false;',
                        '      clearTimeout(timer);',
                        '    };',
                        '  }, [channel, previewId, previewUpdatedAt]);',
                        '  const selectedPreview = preview?.id === previewId && preview?.updatedAt === previewUpdatedAt ? preview : void 0;',
                        '  const previewRows = selectedPreview?.text ? 1 : 0;',
                    ].join('\n');
                },
            ],
            [
                [
                    '  const visibleRailCapacity = Math.max(1, railEntryCapacity - Math.ceil(pathRows / WORKSPACE_ROW_LINES));',
                    '  const railWindowTopIndex = railWindowTop(railFocus, railEntries.length, visibleRailCapacity);',
                    '  const visibleRailRows = railEntries.slice(railWindowTopIndex, railWindowTopIndex + visibleRailCapacity);',
                    '  const capacity = Math.max(1, Math.floor((sessionListHeight - pathRows) / SESSION_ROW_LINES));',
                ].join('\n'),
                [
                    '  const visibleRailCapacity = Math.max(1, railEntryCapacity - Math.ceil((pathRows + previewRows) / WORKSPACE_ROW_LINES));',
                    '  const railWindowTopIndex = railWindowTop(railFocus, railEntries.length, visibleRailCapacity);',
                    '  const visibleRailRows = railEntries.slice(railWindowTopIndex, railWindowTopIndex + visibleRailCapacity);',
                    '  const capacity = Math.max(1, Math.floor((sessionListHeight - pathRows - previewRows) / SESSION_ROW_LINES));',
                ].join('\n'),
            ],
            [
                '                  railEntries.length === entries.length ? t("home-section-workspaces", { n: entries.length }) : t("supervisor-workspace-groups", { registered: entries.length, history: railEntries.length - entries.length }),',
                '                  piBackend || railEntries.length === entries.length ? t("home-section-workspaces", { n: railEntries.length }) : t("supervisor-workspace-groups", { registered: entries.length, history: railEntries.length - entries.length }),',
            ],
            [
                '                      historyOnly: entry.from === "unregistered",',
                '                      historyOnly: !piBackend && entry.from === "unregistered",',
            ],
            [
                /        approval !== null && \/\* @__PURE__ \*\/ (jsx\d*)\(ThemedBox_default, \{ flexShrink: 0, flexDirection: "column", position: "absolute", bottom: 1, left: 0, width: columns, children: /g,
                (match, jsxFn) => [
                    `        previewRows > 0 && /* @__PURE__ */ ${jsxFn}(ThemedBox_default, { height: 1, flexShrink: 0, paddingX: 1, children: /* @__PURE__ */ ${jsxFn}(ThemedText, { dimColor: true, children: truncateWidth(\`\${t(selectedPreview.summary ? "supervisor-pi-summary" : "supervisor-pi-preview")} \\xB7 \${selectedPreview.text}\`, columns - 2) }) }),`,
                    match,
                ].join('\n'),
            ],
        ],
    },
];

function suggestionPartOf(rel, source) {
    if (rel === 'dsh-adapter/plugin.js') return 'plugin';
    if (rel.startsWith('chunks/') && source.includes('// src/adapter/channel/ui-policy.ts')) return 'policy';
    if (rel.startsWith('chunks/') && source.includes('// src/dsh-adapter/channel/core/binding-feed.ts')) return 'feed';
    return undefined;
}

export function patchHost(groupName, source, onMismatch = message => process.emitWarning(message)) {
    const group = hostPatchGroups.find(item => item.name === groupName);
    if (!group) return undefined;
    let patched = source;
    for (const [anchor, replacement] of group.edits) {
        if (typeof anchor === 'string') {
            if (!patched.includes(anchor) || patched.indexOf(anchor) !== patched.lastIndexOf(anchor)) {
                onMismatch(`dsh-pi-backend: incompatible standalone host patch "${group.name}" (${anchor.slice(0, 40)})`);
                return undefined;
            }
            patched = patched.replace(anchor, () => replacement);
            continue;
        }
        const matches = [...patched.matchAll(anchor)];
        if (matches.length !== 1) {
            onMismatch(`dsh-pi-backend: incompatible standalone host patch "${group.name}" (${anchor.source.slice(0, 40)})`);
            return undefined;
        }
        const match = matches[0];
        const next = typeof replacement === 'function'
            ? replacement(match[0], ...match.slice(1), match.index, patched)
            : replacement;
        if (typeof next !== 'string') {
            onMismatch(`dsh-pi-backend: incompatible standalone host patch "${group.name}" (${anchor.source.slice(0, 40)})`);
            return undefined;
        }
        patched = patched.slice(0, match.index) + next + patched.slice(match.index + match[0].length);
    }
    return patched;
}

export function verifyHostPatches(bundleDir, onMismatch = message => process.emitWarning(message)) {
    const files = [
        'dsh-adapter/plugin.js',
        ...readdirSync(join(bundleDir, 'chunks')).filter(name => name.endsWith('.js')).map(name => `chunks/${name}`),
    ];
    const verified = new Set();
    let ok = true;
    const warn = message => {
        ok = false;
        onMismatch(message);
    };
    for (const rel of files) {
        let source = readFileSync(join(bundleDir, rel), 'utf8');
        const suggestionPart = suggestionPartOf(rel, source);
        if (suggestionPart) {
            const withSuggestions = patchSuggestions(suggestionPart, source);
            if (withSuggestions) source = withSuggestions;
        }
        for (const group of hostPatchGroups) {
            if (!group.match(rel, source)) continue;
            const patched = patchHost(group.name, source, warn);
            if (patched === undefined) continue;
            source = patched;
            verified.add(group.name);
        }
    }
    for (const group of hostPatchGroups) {
        if (!verified.has(group.name)) {
            warn(`dsh-pi-backend: standalone host patch "${group.name}" target not found in bundle`);
        }
    }
    return ok && verified.size === hostPatchGroups.length;
}

// Standalone Cordis has no profile loader. Register the Pi plugin and runtime
// host bundle patches before the host resolves --backend or builds /kernel.
// NODE_OPTIONS is inherited by Pi and its tools, so only run in the TUI host entry.
const entry = process.argv[1] ?? '';
const suffix = '/@deepseek-harness-tui/dsh-tui/lib/bundle/dsh-adapter/host-entry.js';
if (entry.endsWith(suffix)) {
    const bundleDir = dirname(dirname(realpathSync(entry)));
    const bundleURL = pathToFileURL(bundleDir + '/').href;
    registerHooks({
        load(url, context, nextLoad) {
            const loaded = nextLoad(url, context);
            if (!url.startsWith(bundleURL) || loaded.format !== 'module') return loaded;
            const rel = url.slice(bundleURL.length);
            let source = loaded.source?.toString() ?? '';
            let changed = false;

            const suggestionPart = suggestionPartOf(rel, source);
            if (suggestionPart) {
                const patched = patchSuggestions(suggestionPart, source);
                if (patched !== undefined) {
                    source = patched;
                    changed = true;
                    noteSuggestionHook(suggestionPart);
                }
            }
            for (const group of hostPatchGroups) {
                if (!group.match(rel, source)) continue;
                const patched = patchHost(group.name, source);
                if (patched !== undefined) {
                    source = patched;
                    changed = true;
                }
            }
            return changed ? { ...loaded, source } : loaded;
        },
    });

    const chunks = join(bundleDir, 'chunks');
    const registries = readdirSync(chunks).filter(name => /^backend-registry-[\w-]+\.js$/.test(name));
    if (registries.length !== 1) throw new Error('Cannot identify the dsh-tui backend registry');
    const registry = await import(pathToFileURL(join(chunks, registries[0])));
    if (!registry.isRegisteredBackend('pi')) {
        const plugin = await import('../register.js');
        if (plugin.manifest.id !== 'pi' || plugin.backend.id !== 'pi') {
            throw new Error('Invalid dsh-tui Pi backend');
        }
        registry.registerBackend({ manifest: plugin.manifest, load: async () => plugin });
    }

    // The updater stops at the non-TTY guard, after the host loads its UI.
    if (process.env.DSH_TUI_CHECK_INTEGRATION === '1') {
        const hostPatchesReady = verifyHostPatches(bundleDir);
        process.once('exit', () => {
            if (registry.isRegisteredBackend('pi') && bundledSuggestionsReady() && hostPatchesReady) {
                writeFileSync(join(process.env.HOME, 'pi-ready'), 'ok');
            }
        });
    }
}
