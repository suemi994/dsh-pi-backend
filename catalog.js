import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readdir, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

function absolute(path) {
    return resolve(path === '~' ? homedir() : path.startsWith('~/') ? join(homedir(), path.slice(2)) : path);
}

function storage(cwd, allProjects) {
    const override = process.env.PI_CODING_AGENT_SESSION_DIR;
    if (override) return { dir: absolute(override), grouped: false };
    const root = join(absolute(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')), 'sessions');
    if (allProjects) return { dir: root, grouped: true };
    const key = absolute(cwd).replace(/^[/\\]/, '').replace(/[/\\:]/g, '-');
    return { dir: join(root, `--${key}--`), grouped: false };
}

async function dirents(dir) {
    try { return await readdir(dir, { withFileTypes: true }); }
    catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
        throw error;
    }
}

function entries(text) {
    return text.split('\n').flatMap(line => {
        if (!line.trim()) return [];
        try {
            const entry = JSON.parse(line);
            return entry && typeof entry.type === 'string' ? [entry] : [];
        } catch { return []; }
    });
}

export function messageText(message) {
    if (typeof message?.content === 'string') return message.content;
    return Array.isArray(message?.content)
        ? message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n')
        : '';
}

const WINDOW = 64 * 1024;
const PROMPT_WINDOW = 4 * WINDOW;
const oneLine = text => text.replace(/[\p{Cc}\s]+/gu, ' ').trim();
const userPrompt = entry => entry.type === 'message' && entry.message?.role === 'user';
function firstPromptText(rows) {
    for (const entry of rows) {
        if (!userPrompt(entry)) continue;
        const text = oneLine(messageText(entry.message));
        if (text) return text;
    }
    return '';
}

function recentMessageText(branch) {
    for (const entry of branch.toReversed()) {
        if (entry.type !== 'message' || !['user', 'assistant'].includes(entry.message?.role)) continue;
        const text = oneLine(messageText(entry.message));
        if (text) return text;
    }
    return '';
}

function entrySummary(entry) {
    return (entry.type === 'compaction' || entry.type === 'branch_summary') && typeof entry.summary === 'string'
        ? entry.summary.trim() : '';
}

async function describe(path, cwd, id) {
    let file;
    try {
        file = await open(path, 'r');
        const stat = await file.stat();
        if (!stat.isFile() || !stat.size) return;
        const readWindow = async (position, size = WINDOW) => {
            const buffer = Buffer.alloc(Math.min(size, stat.size - position));
            const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
            return buffer.toString('utf8', 0, bytesRead);
        };
        const head = await readWindow(0);
        const newline = head.indexOf('\n');
        if (newline === -1 && stat.size > WINDOW) return;
        const [header] = entries(newline === -1 ? head : head.slice(0, newline));
        if (header?.type !== 'session' || typeof header.id !== 'string' ||
            !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(header.id) ||
            typeof header.cwd !== 'string' || !isAbsolute(header.cwd)) return;
        if (id !== undefined && header.id !== id) return;
        if (cwd && absolute(header.cwd) !== absolute(cwd)) return;
        const first = entries(stat.size <= WINDOW ? head : head.slice(0, head.lastIndexOf('\n') + 1)).slice(1);
        let tail = first;
        if (stat.size > WINDOW) {
            const trailing = await readWindow(stat.size - WINDOW);
            tail = entries(trailing.slice(trailing.indexOf('\n') + 1));
        }
        const name = tail.findLast(entry => entry.type === 'session_info');
        const title = (typeof name?.name === 'string' ? name.name : '').trim();
        let promptText = firstPromptText(first);
        if (!title && !promptText && stat.size > WINDOW) {
            // A large opening system message can push the first user prompt out of the usual head window.
            const opening = await readWindow(0, PROMPT_WINDOW);
            promptText = firstPromptText(entries(stat.size <= PROMPT_WINDOW ? opening : opening.slice(0, opening.lastIndexOf('\n') + 1)));
        }
        const branch = piBranch(tail, tail.findLast(entry => typeof entry.id === 'string')?.id);
        const summary = branch.findLast(entry => entrySummary(entry));
        const excerpt = ((summary && oneLine(entrySummary(summary))) || recentMessageText(branch)).slice(0, 240);
        const displayTitle = (title || promptText || excerpt || basename(header.cwd) || header.cwd).slice(0, 160);
        const model = tail.findLast(entry => entry.type === 'model_change' ||
            (entry.type === 'message' && entry.message?.role === 'assistant' && entry.message.model));
        return {
            path,
            summary: {
                id: header.id, backendId: 'pi', kind: { kind: 'root' },
                title: { text: displayTitle, source: title ? 'renamed' : promptText ? 'prompt' : 'fallback' },
                description: excerpt && !excerpt.startsWith(displayTitle) ? excerpt : undefined,
                cwd: header.cwd, createdAt: Date.parse(header.timestamp) || stat.mtimeMs,
                updatedAt: stat.mtimeMs, bytes: stat.size, hasPrompt: stat.size > WINDOW || first.some(userPrompt),
                model: model?.modelId ?? model?.message?.model,
                agentPreset: undefined, label: undefined, branch: undefined, childCount: 0,
            },
        };
    } catch (error) {
        if (!['ENOENT', 'EACCES', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
    } finally { await file?.close(); }
}

async function scan(scope = {}, onPartial, lookup) {
    const cwd = scope.cwd ?? process.cwd();
    const { dir, grouped } = storage(cwd, scope.allProjects);
    const filterCwd = lookup?.cwd ?? (scope.allProjects ? undefined : cwd);
    const dirs = grouped
        ? (await dirents(dir)).filter(entry => entry.isDirectory() || entry.isSymbolicLink()).map(entry => join(dir, entry.name))
        : [dir];
    const paths = [];
    for (const folder of dirs) {
        for (const entry of await dirents(folder)) {
            if (entry.isFile() && entry.name.endsWith('.jsonl')) paths.push(join(folder, entry.name));
        }
    }
    const rows = [];
    const sorted = () => rows.toSorted((a, b) => b.summary.updatedAt - a.summary.updatedAt || a.path.localeCompare(b.path));
    for (let i = 0; i < paths.length; i += 24) {
        const batch = await Promise.all(paths.slice(i, i + 24).map(path => describe(path, filterCwd, lookup?.id)));
        rows.push(...batch.filter(Boolean));
        if (onPartial && (i === 0 || i % 240 === 0)) onPartial(sorted().map(row => row.summary));
    }
    return sorted();
}

export async function resolvePiSession(id, cwd) {
    // A session listed by its header cwd can live in another Pi session folder.
    const matches = await scan({ allProjects: true }, undefined, { id, cwd });
    const unique = new Map();
    for (const row of matches) unique.set(await realpath(row.path), row);
    if (unique.size > 1) throw new Error(`Pi session ID is ambiguous: ${id}`);
    return unique.values().next().value;
}

export async function requirePiSessionFile(path, id, cwd) {
    const row = await describe(path, cwd);
    if (row?.summary.id !== id) throw new Error(`Pi session file is missing or changed: ${path}`);
}

export async function readPiBranch(path) {
    const [, ...all] = entries(await readFile(path, 'utf8'));
    return piBranch(all, all.findLast(item => typeof item.id === 'string')?.id);
}

export function piBranch(all, leafId) {
    const byId = new Map(all.filter(entry => typeof entry.id === 'string').map(entry => [entry.id, entry]));
    if (!byId.size) return all;
    const branch = [];
    const seen = new Set();
    let entry = byId.get(leafId);
    while (entry && !seen.has(entry.id)) {
        branch.push(entry);
        seen.add(entry.id);
        entry = byId.get(entry.parentId);
    }
    return branch.reverse();
}

// Pi's RPC fork/clone switches its active session. Persist a native child
// directly so a dsh-tui fork leaves the original RPC session bound.
export async function writePiFork(path, sessionId, cwd, branch, title) {
    const source = await open(path, 'r');
    let parent;
    try {
        const buffer = Buffer.alloc(WINDOW);
        const { bytesRead } = await source.read(buffer, 0, buffer.length, 0);
        const head = buffer.toString('utf8', 0, bytesRead);
        [parent] = entries(head.slice(0, head.indexOf('\n') + 1));
    } finally { await source.close(); }
    if (parent?.type !== 'session' || parent.id !== sessionId) throw new Error('Pi session file changed');
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    const header = { ...parent, id, cwd, timestamp, parentSession: path };
    const copied = branch.slice();
    if (title) copied.push({
        type: 'session_info', id: randomUUID().slice(0, 8),
        parentId: copied.at(-1)?.id ?? null, timestamp, name: title,
    });
    const destination = join(dirname(path), `${timestamp.replace(/[:.]/g, '-')}_${id}.jsonl`);
    const temporary = `${destination}.tmp`;
    const data = [header, ...copied].map(entry => JSON.stringify(entry)).join('\n') + '\n';
    const output = await open(temporary, 'wx', 0o600);
    try {
        try { await output.writeFile(data); }
        finally { await output.close(); }
        await rename(temporary, destination);
    } finally { await unlink(temporary).catch(() => {}); }
    return { backendId: 'pi', sessionId: id };
}

async function removePiSessionFile(path) {
    const result = spawnSync('trash', path.startsWith('-') ? ['--', path] : [path], {
        encoding: 'utf8', timeout: 10_000,
    });
    if (result.status === 0 || !existsSync(path)) return;
    try {
        await unlink(path);
    } catch (error) {
        const stderr = result.stderr?.trim().split(/\r?\n/)[0];
        const hint = [result.error?.message, stderr].filter(Boolean).join(' · ');
        throw new Error(`${error.message}${hint ? ` (trash: ${hint})` : ''}`, { cause: error });
    }
}

export function createPiCliCatalog() {
    return {
        async list(scope, onPartial) { return (await scan(scope, onPartial)).map(row => row.summary); },
        async info(id, cwd) { return (await resolvePiSession(id, cwd))?.summary; },
        async preview(id, { cwd, limit = 8 } = {}) {
            if (limit <= 0) return [];
            const row = await resolvePiSession(id, cwd);
            if (!row) return [];
            const preview = (await readPiBranch(row.path)).flatMap(entry => {
                const at = Date.parse(entry.timestamp) || undefined;
                const summary = entrySummary(entry);
                if (summary) return [{ role: 'assistant', text: summary.slice(0, 2000), at, summary: true }];
                const role = entry.type === 'message' && entry.message?.role;
                if (role !== 'user' && role !== 'assistant') return [];
                const text = messageText(entry.message).trim();
                return text ? [{ role, text: text.slice(0, 2000), at }] : [];
            });
            const summary = preview.findLast(entry => entry.summary);
            const recent = preview.filter(entry => !entry.summary || entry === summary).slice(-limit);
            // Keep the latest checkpoint available even if many exchanges followed it.
            if (summary && !recent.includes(summary)) recent.splice(0, 1, summary);
            return recent;
        },
        async delete(id, cwd) {
            const row = await resolvePiSession(id, cwd);
            if (!row) throw new Error(`Pi session not found: ${id}`);
            const path = await realpath(row.path);
            if (!path.endsWith('.jsonl')) throw new Error(`Not a Pi session file: ${path}`);
            await requirePiSessionFile(path, id, cwd);
            await removePiSessionFile(path);
        },
    };
}
