import { registerHooks } from 'node:module';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { noteSuggestionHook } from '../prompt-suggestions.js';

const runtime = new URL('../prompt-suggestions.js', import.meta.url).href;
const edits = {
    policy: [
        ['  "attachedContexts"\n];', '  "promptSuggestion",\n  "attachedContexts"\n];'],
    ],
    feed: [
        ['facts?.observe(batch, session, current);', 'facts?.observe(batch, session, current, meta);'],
    ],
    plugin: [
        ['function createSessionControls(deps) {', `import { createSuggestions, bundledSuggestionsReady, visibleSuggestion as piVisible, acceptSuggestion as piAccept } from "${runtime}";
function createSessionControls(deps) {
  const piSuggestions = createSuggestions(deps.state);`],
        ['const observe = (batch, session, current) => {', `const observe = (batch, session, current, meta) => {
    if (bundledSuggestionsReady()) piSuggestions.observe(batch, session, current, meta);`],
        ['const reset = () => {\n    backendCommands = [];', `const reset = () => {
    piSuggestions.reset();
    backendCommands = [];`],
        ['    seed,\n    observe,\n    reset,', '    clearPiSuggestion: piSuggestions.reset,\n    seed,\n    observe,\n    reset,'],
        ['  const feed = createBindingFeed(ctx, {', `  owner.own(controls.clearPiSuggestion);
  const feed = createBindingFeed(ctx, {`],
        ['  use_input_default((input, key, event) => {\n    if (selectionActive) return;\n    if (editorBusyRef.current) return;', `  const [acceptedPiSuggestion, acceptPiSuggestion] = React24.useState();
  const visiblePiSuggestion = piVisible(channel, acceptedPiSuggestion, value,
    draftImagesRef.current.size > 0 || expanded || helpOpen || selectionActive ||
    suspended || fileOverlayOpen || overlayOpen || (vimEnabled && !vimInsert));
  use_input_default((input, key, event) => {
    if (selectionActive) return;
    if (editorBusyRef.current) return;`],
        ['    if (key.tab && channel.working && value2.trim() !== "") {', `    if (piAccept(channel, visiblePiSuggestion, value2, key, event, acceptPiSuggestion, setInput)) return;
    if (key.tab && channel.working && value2.trim() !== "") {`],
        ['    floatersOpen && /* @__PURE__ */ jsxs22(OverlayAbove,', `    visiblePiSuggestion && jsx27(ThemedBox_default, { paddingLeft: 2, children:
      jsx27(ThemedText, { dimColor: true, wrap: "truncate-end", children:
        (getLang() === "zh" ? "Tab 接受" : "Tab to accept") + " · " + visiblePiSuggestion.text }) }),
    floatersOpen && /* @__PURE__ */ jsxs22(OverlayAbove,`],
    ],
};

export function patchSuggestions(part, source) {
    for (const [anchor, replacement] of edits[part]) {
        if (!source.includes(anchor) || source.indexOf(anchor) !== source.lastIndexOf(anchor)) return;
        source = source.replace(anchor, () => replacement);
    }
    return source;
}

// NODE_OPTIONS is inherited by Pi and its tools. Only hook the standalone host.
const standalonePreloadKey = Symbol.for('dsh-pi-backend.standalone-preload');
const entry = process.argv[1] ?? '';
if (!globalThis[standalonePreloadKey] && entry.endsWith('/@deepseek-harness-tui/dsh-tui/lib/bundle/dsh-adapter/host-entry.js')) {
    const bundle = new URL('../', pathToFileURL(realpathSync(entry))).href;
    registerHooks({
        load(url, context, nextLoad) {
            const loaded = nextLoad(url, context);
            if (!url.startsWith(bundle) || loaded.format !== 'module') return loaded;
            const path = url.slice(bundle.length);
            const source = loaded.source?.toString() ?? '';
            let part;
            if (path === 'dsh-adapter/plugin.js') part = 'plugin';
            else if (path.startsWith('chunks/') && source.includes('// src/adapter/channel/ui-policy.ts')) part = 'policy';
            else if (path.startsWith('chunks/') && source.includes('// src/dsh-adapter/channel/core/binding-feed.ts')) part = 'feed';
            else return loaded;
            const patched = patchSuggestions(part, source);
            if (!patched) return loaded;
            noteSuggestionHook(part);
            return { ...loaded, source: patched };
        },
    });
}
