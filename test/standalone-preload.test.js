import assert from 'node:assert/strict';
import test from 'node:test';
import { PiCliSession, piSessionPrefs } from '../session.js';
import { patchHost } from '../patches/standalone-preload.js';

test('standalone host patcher updates anchors and degrades with warnings on mismatch', () => {
    const warnings = [];
    const policy = '  "sessionRef",\n  "backendCapabilities",';
    assert.match(patchHost('ui-policy', policy, m => warnings.push(m)), /"infoStatus"/);
    assert.equal(warnings.length, 0);

    assert.equal(patchHost('ui-policy', policy + '\n' + policy, m => warnings.push(m)), undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /incompatible standalone host patch "ui-policy"/);

    assert.equal(patchHost('i18n', 'no-matching-anchor', m => warnings.push(m)), undefined);
    assert.equal(warnings.length, 2);

    const i18n = '  "supervisor-hint-session-rename": { zh: "a", en: "b" },';
    const patchedI18n = patchHost('i18n', i18n, m => warnings.push(m));
    assert.match(patchedI18n, /"supervisor-pi-summary"/);
    assert.match(patchedI18n, /"supervisor-pi-preview"/);
    assert.equal(warnings.length, 2);
});

test('ephemeral mode rejects Pi session resume and skips session prefs writes', async t => {
    const previous = process.env.DSH_TUI_EPHEMERAL;
    process.env.DSH_TUI_EPHEMERAL = '1';
    t.after(() => {
        if (previous === undefined) delete process.env.DSH_TUI_EPHEMERAL;
        else process.env.DSH_TUI_EPHEMERAL = previous;
    });

    const prefs = piSessionPrefs({ dataDir: '/nonexistent/should-not-write' });
    prefs.setLastSession('abc');
    assert.equal(prefs.lastSession(), undefined);

    const resumed = new PiCliSession({
        kind: 'resume',
        cwd: process.cwd(),
        native: { summary: { id: 'abc', cwd: process.cwd() }, path: '/nonexistent/session.jsonl' },
    }, {});
    await assert.rejects(() => resumed.start(), /Cannot resume a Pi session in ephemeral mode/);
});
