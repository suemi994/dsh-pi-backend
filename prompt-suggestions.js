// Only enable queries once the host has loaded all three integration points.
const loaded = new Set();
export function noteSuggestionHook(part) {
    loaded.add(part);
}
export function bundledSuggestionsReady() {
    return ['policy', 'feed', 'plugin'].every(part => loaded.has(part));
}

export function createSuggestions(state) {
    let answeredTurn;
    let request;
    let sequence = 0;

    function reset() {
        answeredTurn = undefined;
        request?.abort();
        request = undefined;
        state().promptSuggestion = undefined;
    }

    async function predict(session, current) {
        const controller = request = new AbortController();
        try {
            const text = await session.capabilities.promptSuggestion.suggest(controller.signal);
            if (text && !controller.signal.aborted && current()) {
                state().promptSuggestion = { id: ++sequence, text };
                state().emit();
            }
        } catch {
            // An optional side query must never interrupt the main conversation.
        } finally {
            if (request === controller) request = undefined;
        }
    }

    function observe(batch, session, current, meta) {
        if (meta?.replay || !session.capabilities.promptSuggestion) return;
        for (const event of batch) {
            if (event.type === 'turn.start' || event.type === 'session.reset'
                || event.type === 'compaction.start'
                || (event.type === 'session.status' && event.status === 'disposed')) {
                reset();
            } else if (event.type === 'assistant.message'
                && event.blocks.some(block => block.type === 'text' && block.text.trim())) {
                answeredTurn = event.turn;
            } else if (event.type === 'turn.end') {
                const answered = answeredTurn === event.turn;
                answeredTurn = undefined;
                if (answered && event.reason.kind === 'completed') void predict(session, current);
            }
        }
    }
    return { observe, reset };
}

export function visibleSuggestion(channel, accepted, value, blocked) {
    const suggestion = channel.promptSuggestion;
    if (!suggestion || suggestion.id === accepted || value !== '' || blocked ||
        channel.attachedContexts?.length || channel.pending.length || channel.status !== 'idle' ||
        channel.working) return;
    return suggestion;
}

export function acceptSuggestion(channel, visible, value, key, event, markAccepted, setInput) {
    if (!visible || !key.tab || key.shift || key.ctrl || key.meta || key.super ||
        visibleSuggestion(channel, undefined, value, false)?.id !== visible.id) return false;
    event.stopImmediatePropagation();
    markAccepted(visible.id);
    setInput(visible.text, visible.text.length, 'step');
    return true;
}
