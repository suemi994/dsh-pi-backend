import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { piCliBackend, piCliManifest } from '../backend.js';
import { createPiCliCatalog, piBranch, writePiFork } from '../catalog.js';

test('Pi registers its public backend identifier and display labels as pi', async () => {
    const plugin = JSON.parse(await readFile(new URL('../dsh-plugin.json', import.meta.url), 'utf8'));
    const contribution = plugin.contributes['x-dsh-tui'][0];
    assert.equal(piCliManifest.id, 'pi');
    assert.equal(piCliBackend.id, 'pi');
    assert.equal(piCliManifest.label.text, 'pi');
    assert.equal(piCliManifest.shortLabel, 'pi');
    assert.equal(piCliManifest.product, 'pi');
    assert.equal(piCliBackend.descriptor.label, 'pi');
    assert.equal(contribution.spec.id, 'pi');
    assert.equal(contribution.spec.label.text, 'pi');
    assert.equal(contribution.spec.shortLabel, 'pi');
    assert.equal(contribution.spec.product, 'pi');
});

test('Pi fork files preserve the selected branch as a new native session', async t => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-pi-fork-'));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const path = join(temp, 'source.jsonl');
    const header = { type: 'session', id: 'source', cwd: temp, timestamp: '2026-01-01T00:00:00.000Z' };
    const branch = [
        { type: 'message', id: 'user-1', parentId: null, message: { role: 'user', content: 'First' } },
        { type: 'message', id: 'assistant-1', parentId: 'user-1', message: { role: 'assistant', content: 'Reply' } },
        { type: 'message', id: 'user-2', parentId: 'assistant-1', message: { role: 'user', content: 'Second' } },
    ];
    const source = [header, ...branch].map(entry => JSON.stringify(entry)).join('\n') + '\n';
    await writeFile(path, source);

    assert.deepEqual(piBranch(branch, 'assistant-1').map(entry => entry.id), ['user-1', 'assistant-1']);
    const ref = await writePiFork(path, 'source', temp, branch, 'Forked title');
    assert.equal(ref.backendId, 'pi');
    const files = await readdir(temp);
    const forkFile = files.find(name => name !== 'source.jsonl' && name.endsWith('.jsonl'));
    assert.ok(forkFile);
    const forkPath = join(temp, forkFile);
    const rows = (await readFile(forkPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(rows[0].id, ref.sessionId);
    assert.equal(rows[0].parentSession, path);
    assert.equal(rows[0].cwd, temp);
    assert.deepEqual(rows.slice(1, 4), branch);
    assert.equal(rows[4].type, 'session_info');
    assert.equal(rows[4].name, 'Forked title');
    assert.equal(await readFile(path, 'utf8'), source);
    assert.equal(files.some(name => name.endsWith('.tmp')), false);
    if (process.platform !== 'win32') assert.equal((await stat(forkPath)).mode & 0o777, 0o600);
    assert.equal(dirname(forkPath), temp);
});

test('Pi catalog deletes only the requested native session', async t => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-pi-delete-'));
    const project = join(temp, 'project');
    const oldSessionDir = process.env.PI_CODING_AGENT_SESSION_DIR;
    const oldPath = process.env.PATH;
    t.after(async () => {
        if (oldSessionDir === undefined) delete process.env.PI_CODING_AGENT_SESSION_DIR;
        else process.env.PI_CODING_AGENT_SESSION_DIR = oldSessionDir;
        process.env.PATH = oldPath;
        await rm(temp, { recursive: true, force: true });
    });
    await writeFile(join(temp, 'keep.jsonl'), [
        { type: 'session', id: 'keep', cwd: project, timestamp: '2026-01-01T00:00:00.000Z' },
        { type: 'message', id: 'keep-user', parentId: null, message: { role: 'user', content: 'Keep me' } },
    ].map(entry => JSON.stringify(entry)).join('\n') + '\n');
    const removePath = join(temp, 'remove.jsonl');
    await writeFile(removePath, [
        { type: 'session', id: 'remove', cwd: project, timestamp: '2026-01-02T00:00:00.000Z' },
        { type: 'message', id: 'remove-user', parentId: null, message: { role: 'user', content: 'Delete me' } },
    ].map(entry => JSON.stringify(entry)).join('\n') + '\n');

    process.env.PI_CODING_AGENT_SESSION_DIR = temp;
    process.env.PATH = '';
    const catalog = createPiCliCatalog();
    await catalog.delete('remove', project);

    await assert.rejects(access(removePath));
    assert.equal((await catalog.info('keep', project)).id, 'keep');
    await assert.rejects(catalog.delete('missing', project), /Pi session not found/);
});

test('Pi catalog can preview and delete a listed session stored under another project', async t => {
    const temp = await mkdtemp(join(tmpdir(), 'dsh-pi-imported-'));
    const { PI_CODING_AGENT_DIR, PI_CODING_AGENT_SESSION_DIR, PATH } = process.env;
    t.after(async () => {
        for (const [key, value] of Object.entries({ PI_CODING_AGENT_DIR, PI_CODING_AGENT_SESSION_DIR, PATH })) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        await rm(temp, { recursive: true, force: true });
    });
    process.env.PI_CODING_AGENT_DIR = temp;
    delete process.env.PI_CODING_AGENT_SESSION_DIR;
    process.env.PATH = '';
    const project = join(temp, 'project');
    const folder = join(temp, 'sessions', '--imported--');
    await mkdir(folder, { recursive: true });
    const path = join(folder, 'native.jsonl');
    const timestamp = '2026-01-01T00:00:00.000Z';
    const header = { type: 'session', id: 'native', cwd: project, timestamp };
    const transcript = [
        { type: 'message', id: 'system', parentId: null, message: { role: 'system', content: 'x'.repeat(84 * 1024) } },
        { type: 'message', id: 'user', parentId: 'system', message: { role: 'user', content: 'Start' } },
        { type: 'compaction', id: 'compact', parentId: 'user', summary: 'Compacted history' },
        { type: 'branch_summary', id: 'summary', parentId: 'compact', summary: 'Selected branch summary' },
        { type: 'branch_summary', id: 'discarded', parentId: 'user', summary: 'Another branch summary' },
        { type: 'message', id: 'reply', parentId: 'summary', message: { role: 'assistant', content: 'Recent answer' } },
        { type: 'message', id: 'last', parentId: 'reply', message: { role: 'user', content: 'Latest prompt' } },
    ];
    const writeSession = (file, cwd) => writeFile(file, [{ ...header, cwd }, ...transcript]
        .map(entry => JSON.stringify(entry)).join('\n') + '\n');
    await writeSession(path, project);
    const otherPath = join(folder, 'other.jsonl');
    await writeSession(otherPath, join(temp, 'other'));

    const catalog = createPiCliCatalog();
    const listed = (await catalog.list({ allProjects: true })).find(row => row.cwd === project);
    assert.equal(listed.id, header.id);
    assert.deepEqual(listed.title, { text: 'Start', source: 'prompt' });
    assert.equal(listed.description, 'Selected branch summary');
    const preview = await catalog.preview(listed.id, { cwd: listed.cwd, limit: 2 });
    assert.deepEqual(preview.map(entry => entry.text), ['Selected branch summary', 'Latest prompt']);
    assert.equal(preview[0].summary, true);
    await assert.rejects(catalog.delete(listed.id), /Pi session ID is ambiguous/);
    await catalog.delete(listed.id, listed.cwd);
    await assert.rejects(access(path), { code: 'ENOENT' });
    await access(otherPath);
});
