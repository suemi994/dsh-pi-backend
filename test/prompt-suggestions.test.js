import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { PiCliSession } from '../session.js';
import { createSuggestions, visibleSuggestion, acceptSuggestion } from '../prompt-suggestions.js';
import { patchSuggestions } from '../patches/pi-suggestions-preload.js';

const start = { type: 'turn.start', turn: 1 };
const answer = { type: 'assistant.message', turn: 1, blocks: [{ type: 'text', text: 'Done' }] };
const end = { type: 'turn.end', turn: 1, reason: { kind: 'completed' } };

function fixture(suggest) {
    const channel = { status: 'idle', pending: [], emits: 0, emit() { this.emits++; } };
    const controls = createSuggestions(() => channel);
    const session = { capabilities: { promptSuggestion: { suggest } } };
    const observe = (events, replay = false, current = () => true) =>
        controls.observe(events, session, current, { replay });
    return { channel, observe, reset: controls.reset };
}

test('completed live Pi reply generates one hint and plain Tab edits the draft once', async () => {
    const ask = test.mock.fn(async () => ({ answer: ' Show the diff. ' }));
    const pi = { host: {}, capabilities: { sideQuery: { ask } } };
    const { channel, observe } = fixture(PiCliSession.prototype.suggestFollowUp.bind(pi));
    observe([start, answer]);
    assert.equal(ask.mock.callCount(), 0);
    observe([end, end]);
    await setImmediate();
    assert.equal(ask.mock.callCount(), 1);
    assert.equal(channel.emits, 1);
    const hint = visibleSuggestion(channel, undefined, '', false);
    assert.equal(hint.text, 'Show the diff.');
    assert.equal(visibleSuggestion(channel, undefined, 'draft', false), undefined);
    assert.equal(visibleSuggestion(channel, undefined, '', true), undefined);
    for (const change of [{ working: true }, { pending: [{}] }, { status: 'running' }, { attachedContexts: [{}] }]) {
        assert.equal(visibleSuggestion({ ...channel, ...change }, undefined, '', false), undefined);
    }
    const event = { stopImmediatePropagation: test.mock.fn() };
    const edit = test.mock.fn();
    let accepted;
    const press = (key, value = '') => acceptSuggestion(channel, hint, value, key, event, id => accepted = id, edit);
    for (const key of [{ return: true }, { tab: true, shift: true }, { tab: true, ctrl: true }]) {
        assert.equal(press(key), false);
    }
    assert.equal(press({ tab: true }, 'draft'), false);
    assert.equal(press({ tab: true }), true);
    assert.equal(event.stopImmediatePropagation.mock.callCount(), 1);
    assert.deepEqual(edit.mock.calls.map(call => call.arguments), [[hint.text, hint.text.length, 'step']]);
    assert.equal(visibleSuggestion(channel, accepted, '', false), undefined);
    observe([start]);
    assert.equal(channel.promptSuggestion, undefined);
    assert.equal(press({ tab: true }), false);
});

test('history, failed turns, reasoning alone and unmatched ends never predict', () => {
    const suggest = test.mock.fn();
    const { observe } = fixture(suggest);
    observe([start, answer, end], true);
    observe([start, answer, { ...end, reason: { kind: 'aborted' } }]);
    observe([start, { ...answer, blocks: [{ type: 'reasoning', text: 'thinking' }] }, end]);
    observe([start, answer, { ...end, turn: 2 }]);
    assert.equal(suggest.mock.callCount(), 0);
});

test('reset, disposal, compaction and new turns abort and discard late results', async () => {
    for (const event of [start, { type: 'session.reset' }, { type: 'session.status', status: 'disposed' },
        { type: 'compaction.start' }, null]) {
        const suggest = test.mock.fn(async () => 'late');
        const { observe, reset, channel } = fixture(suggest);
        observe([start, answer, end]);
        if (event) observe([event]);
        else reset();
        assert.ok(suggest.mock.calls[0].arguments[0].aborted);
        await setImmediate();
        assert.equal(channel.emits, 0);
    }
});

test('stale bindings, empty suggestions and side query failures stay silent', async () => {
    for (const result of ['late', undefined, new Error('offline')]) {
        const { observe, channel } = fixture(async () => {
            if (result instanceof Error) throw result;
            return result;
        });
        observe([start, answer, end], false, () => result !== 'late');
        await setImmediate();
        assert.equal(channel.emits, 0);
    }
});

test('bundle adapter forwards replay metadata and rejects ambiguous or missing anchors', () => {
    const feed = 'facts?.observe(batch, session, current);';
    assert.equal(patchSuggestions('feed', feed), 'facts?.observe(batch, session, current, meta);');
    assert.equal(patchSuggestions('feed', feed + feed), undefined);
    assert.equal(patchSuggestions('plugin', 'function createSessionControls(deps) {'), undefined);
    assert.match(patchSuggestions('policy', '  "attachedContexts"\n];'), /"promptSuggestion"/);
});
