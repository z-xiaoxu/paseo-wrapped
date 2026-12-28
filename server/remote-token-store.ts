import { spawn } from "node:child_process";
import { normalizeProviderFamily, prettifyModelName } from "./aggregator";
import type { RawTokenEvent } from "./token-store";

export interface RemoteTokenTarget {
  serverId: string;
  label: string;
  targetDescription: string;
}

interface RemoteTokenCacheEntry {
  fetchedAt: number;
  ok: boolean;
  events: RawTokenEvent[];
  sources: string[];
}

const remoteTokenCache = new Map<string, RemoteTokenCacheEntry>();
const remoteTokenInFlight = new Map<string, Promise<RemoteTokenCacheEntry>>();
const REMOTE_TOKEN_TTL_MS = 5 * 60_000;
const REMOTE_TOKEN_FAIL_TTL_MS = 30_000;
const SSH_TIMEOUT_MS = 45_000;

const SSH_TARGET_RE = /^ssh:\/\/([A-Za-z0-9._@-]+?)(?::(\d{1,5}))?(?:\s|$|\/)/;

function parseSshTarget(targetDescription: string): { host: string; port: string | null } | null {
  const m = SSH_TARGET_RE.exec(targetDescription.trim());
  if (!m) return null;
  const host = m[1];
  if (!host || host.startsWith("-")) return null;
  const port = m[2] ?? null;
  if (port !== null) {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  }
  return { host, port };
}

// Self-contained Node script executed over stdin on SSH-connected Paseo daemons.
// Uses a lightweight per-file incremental cache (mtimeMs + size) on the remote host so historical
// logs are parsed only once; subsequent refreshes only parse newly modified session files (~0.5-1s).
const REMOTE_TOKEN_SCRIPT = String.raw`
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = os.homedir();
const primaryCachePath = path.join(home, ".cache", "paseo-wrapped-token-cache-v1.json");
const fallbackCachePath = path.join(os.tmpdir(), "paseo-wrapped-token-cache-v1.json");

function loadCache() {
  for (const p of [primaryCachePath, fallbackCachePath]) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
      if (parsed && parsed.v === 1 && parsed.files && typeof parsed.files === "object") {
        return { path: p, files: parsed.files };
      }
    } catch {}
  }
  return { path: primaryCachePath, files: {} };
}

function saveCache(preferredPath, files) {
  const payload = JSON.stringify({ v: 1, files });
  const targets = preferredPath === fallbackCachePath
    ? [fallbackCachePath]
    : [primaryCachePath, fallbackCachePath];
  for (const p of targets) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = p + ".tmp." + process.pid;
      fs.writeFileSync(tmp, payload, "utf8");
      fs.renameSync(tmp, p);
      return;
    } catch {}
  }
}

function walk(dir, out, depth) {
  if (depth < 0 || !fs.existsSync(dir)) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out, depth - 1);
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(full);
  }
}

function makeFileBuckets() {
  const map = new Map();
  return {
    add(tsMs, agentLabel, providerHint, rawModel, inU, cr, out, rsn) {
      if (!Number.isFinite(tsMs) || inU + cr + out <= 0) return;
      const slot = Math.floor(tsMs / 1800000) * 1800000;
      const key = slot + "\0" + agentLabel + "\0" + providerHint + "\0" + (rawModel || "");
      let cur = map.get(key);
      if (!cur) {
        cur = [slot, agentLabel, providerHint, rawModel || "", 0, 0, 0, 0];
        map.set(key, cur);
      }
      cur[4] += inU;
      cur[5] += cr;
      cur[6] += out;
      cur[7] += rsn;
    },
    values() { return Array.from(map.values()); },
  };
}

function parseAntigravity(txt) {
  const fb = makeFileBuckets();
  for (const line of txt.split("\n")) {
    if (!line || !line.includes("input_tokens")) continue;
    try {
      const o = JSON.parse(line);
      if (typeof o.input_tokens !== "number" && typeof o.output_tokens !== "number") continue;
      if (!o.created_at) continue;
      const inU = Math.max(0, Math.round(o.input_tokens || 0));
      const cr = Math.max(0, Math.round(o.cache_read_tokens || 0));
      const out = Math.max(0, Math.round(o.output_tokens || 0));
      if (inU + cr + out > 0) fb.add(Date.parse(o.created_at), "Antigravity", "Gemini", o.model || "", inU, cr, out, 0);
    } catch {}
  }
  return fb.values();
}

function parseCodex(txt) {
  const fb = makeFileBuckets();
  let curModel = "";
  let prev = null;
  for (const line of txt.split("\n")) {
    if (!line) continue;
    if (line.includes('"turn_context"') || line.includes('"session_meta"')) {
      try {
        const o = JSON.parse(line);
        if (o.payload && o.payload.model) curModel = o.payload.model;
      } catch {}
      continue;
    }
    if (!line.includes('"token_count"')) continue;
    try {
      const o = JSON.parse(line);
      if (o.type !== "event_msg" || !o.payload || o.payload.type !== "token_count") continue;
      const tot = o.payload.info && o.payload.info.total_token_usage;
      if (!tot) continue;
      const inT = Math.max(0, Math.round(tot.input_tokens || 0));
      const crT = Math.max(0, Math.round(tot.cached_input_tokens || 0));
      const outT = Math.max(0, Math.round(tot.output_tokens || 0));
      const rsnT = Math.max(0, Math.round(tot.reasoning_output_tokens || 0));
      let dIn, dCr, dOut, dRsn;
      if (!prev || inT < prev[0] || outT < prev[2]) {
        dIn = inT; dCr = crT; dOut = outT; dRsn = rsnT;
      } else {
        dIn = inT - prev[0];
        dCr = Math.max(0, crT - prev[1]);
        dOut = outT - prev[2];
        dRsn = Math.max(0, rsnT - prev[3]);
      }
      prev = [inT, crT, outT, rsnT];
      if (dIn === 0 && dCr === 0 && dOut === 0) continue;
      if (!o.timestamp) continue;
      fb.add(Date.parse(o.timestamp), "Codex", "Codex", curModel, Math.max(0, dIn - dCr), dCr, dOut, dRsn);
    } catch {}
  }
  return fb.values();
}

function parsePi(txt) {
  const fb = makeFileBuckets();
  for (const line of txt.split("\n")) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const o = JSON.parse(line);
      const u = o.message && o.message.usage;
      if (!u || !o.timestamp) continue;
      const inU = Math.max(0, Math.round((u.input || 0) + (u.cacheWrite || 0)));
      const cr = Math.max(0, Math.round(u.cacheRead || 0));
      const out = Math.max(0, Math.round(u.output || 0));
      const rsn = Math.max(0, Math.round(u.reasoning || 0));
      if (inU + cr + out > 0) fb.add(Date.parse(o.timestamp), "Pi", "Pi", (o.message && o.message.model) || "", inU, cr, out, rsn);
    } catch {}
  }
  return fb.values();
}

function parseClaude(txt) {
  const fb = makeFileBuckets();
  for (const line of txt.split("\n")) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const o = JSON.parse(line);
      const u = o.message && o.message.usage;
      if (!u || !o.timestamp) continue;
      const inU = Math.max(0, Math.round((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)));
      const cr = Math.max(0, Math.round(u.cache_read_input_tokens || 0));
      const out = Math.max(0, Math.round(u.output_tokens || 0));
      if (inU + cr + out > 0) fb.add(Date.parse(o.timestamp), "Claude Code", "Claude", (o.message && o.message.model) || "", inU, cr, out, 0);
    } catch {}
  }
  return fb.values();
}

const cacheState = loadCache();
const cacheFiles = cacheState.files;
const seen = new Set();
let dirty = false;

const targets = [];

const agyRoot = path.join(home, ".gemini", "antigravity-cli", "brain");
if (fs.existsSync(agyRoot)) {
  try {
    for (const e of fs.readdirSync(agyRoot, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(agyRoot, e.name, ".system_generated", "logs", "transcript.jsonl");
      if (fs.existsSync(p)) targets.push({ p, src: "Antigravity", parse: parseAntigravity });
    }
  } catch {}
}

const codexFiles = [];
walk(path.join(home, ".codex", "sessions"), codexFiles, 5);
walk(path.join(home, ".codex", "archived_sessions"), codexFiles, 5);
for (const p of codexFiles) targets.push({ p, src: "Codex", parse: parseCodex });

const piFiles = [];
walk(path.join(home, ".pi", "agent", "sessions"), piFiles, 5);
for (const p of piFiles) targets.push({ p, src: "Pi", parse: parsePi });

const claudeFiles = [];
walk(path.join(home, ".claude", "projects"), claudeFiles, 5);
for (const p of claudeFiles) targets.push({ p, src: "Claude Code", parse: parseClaude });

const merged = new Map();
const sources = new Set();

for (const item of targets) {
  seen.add(item.p);
  let st;
  try { st = fs.statSync(item.p); } catch { continue; }
  const m = Math.round(st.mtimeMs);
  const s = st.size;
  let entry = cacheFiles[item.p];
  if (!entry || entry.m !== m || entry.s !== s || !Array.isArray(entry.b)) {
    let txt;
    try { txt = fs.readFileSync(item.p, "utf8"); } catch { continue; }
    entry = { m, s, src: item.src, b: item.parse(txt) };
    cacheFiles[item.p] = entry;
    dirty = true;
  }
  if (entry.b.length > 0) {
    sources.add(entry.src || item.src);
    for (const row of entry.b) {
      const key = row[0] + "\0" + row[1] + "\0" + row[2] + "\0" + row[3];
      let cur = merged.get(key);
      if (!cur) {
        cur = [row[0], row[1], row[2], row[3], 0, 0, 0, 0];
        merged.set(key, cur);
      }
      cur[4] += row[4];
      cur[5] += row[5];
      cur[6] += row[6];
      cur[7] += row[7];
    }
  }
}

for (const k of Object.keys(cacheFiles)) {
  if (!seen.has(k)) {
    delete cacheFiles[k];
    dirty = true;
  }
}

if (dirty) saveCache(cacheState.path, cacheFiles);

process.stdout.write(JSON.stringify({ sources: Array.from(sources), events: Array.from(merged.values()) }));
`;

function runSshNodeScript(host: string, port: string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=5",
      ...(port ? ["-p", port] : []),
      "--",
      host,
      "node -",
    ];
    const child = spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        reject(new Error(`SSH token scan timed out for ${host}`));
      }
    }, SSH_TIMEOUT_MS);

    child.stdout.on("data", (buf: Buffer) => chunks.push(buf));
    child.stderr.on("data", (buf: Buffer) => errChunks.push(buf));
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve(Buffer.concat(chunks).toString("utf8"));
      } else {
        const stderr = Buffer.concat(errChunks).toString("utf8").trim().slice(0, 200);
        reject(new Error(`SSH token scan exited ${code} for ${host}: ${stderr}`));
      }
    });

    child.stdin.end(REMOTE_TOKEN_SCRIPT);
  });
}

function refreshRemoteHostTokens(target: RemoteTokenTarget): Promise<RemoteTokenCacheEntry> {
  const existing = remoteTokenInFlight.get(target.serverId);
  if (existing) return existing;

  const task = (async (): Promise<RemoteTokenCacheEntry> => {
    const parsedTarget = parseSshTarget(target.targetDescription);
    if (!parsedTarget) {
      const miss: RemoteTokenCacheEntry = {
        fetchedAt: Date.now(),
        ok: false,
        events: [],
        sources: [],
      };
      remoteTokenCache.set(target.serverId, miss);
      return miss;
    }

    try {
      const raw = await runSshNodeScript(parsedTarget.host, parsedTarget.port);
      const payload = JSON.parse(raw) as {
        sources?: string[];
        events?: Array<[number, string, string, string, number, number, number, number]>;
      };
      const events: RawTokenEvent[] = [];
      for (const tuple of payload.events ?? []) {
        const [tsMs, agentLabel, providerHint, rawModel, inputUncached, cacheRead, output, reasoning] =
          tuple;
        if (!Number.isFinite(tsMs)) continue;
        const model = prettifyModelName(rawModel, providerHint || "Other");
        const low = model.toLowerCase();
        let providerFamily: string;
        if (agentLabel === "Antigravity") {
          providerFamily = low.includes("claude")
            ? "Claude"
            : low.includes("gpt")
              ? "Codex"
              : "Gemini";
        } else if (agentLabel === "Claude Code") {
          providerFamily = normalizeProviderFamily("claude");
        } else {
          providerFamily = providerHint || normalizeProviderFamily(agentLabel);
        }

        events.push({
          tsMs,
          agentLabel,
          providerFamily,
          model,
          inputUncached: Math.max(0, Math.round(inputUncached || 0)),
          cacheRead: Math.max(0, Math.round(cacheRead || 0)),
          output: Math.max(0, Math.round(output || 0)),
          reasoning: Math.max(0, Math.round(reasoning || 0)),
        });
      }

      const entry: RemoteTokenCacheEntry = {
        fetchedAt: Date.now(),
        ok: true,
        events,
        sources: Array.isArray(payload.sources) ? payload.sources : [],
      };
      remoteTokenCache.set(target.serverId, entry);
      return entry;
    } catch (err) {
      console.error(`[paseo-wrapped] remote token fetch failed for ${target.label}:`, err);
      const prev = remoteTokenCache.get(target.serverId);
      // Keep last good snapshot if we had one, just bump its timestamp slightly so we retry after fail TTL
      if (prev && prev.ok) {
        const kept: RemoteTokenCacheEntry = {
          ...prev,
          fetchedAt: Date.now() - REMOTE_TOKEN_TTL_MS + REMOTE_TOKEN_FAIL_TTL_MS,
        };
        remoteTokenCache.set(target.serverId, kept);
        return kept;
      }
      const failed: RemoteTokenCacheEntry = {
        fetchedAt: Date.now(),
        ok: false,
        events: [],
        sources: [],
      };
      remoteTokenCache.set(target.serverId, failed);
      return failed;
    } finally {
      remoteTokenInFlight.delete(target.serverId);
    }
  })();

  remoteTokenInFlight.set(target.serverId, task);
  return task;
}

async function fetchRemoteHostTokens(target: RemoteTokenTarget): Promise<RemoteTokenCacheEntry> {
  const cached = remoteTokenCache.get(target.serverId);
  if (cached) {
    const ttl = cached.ok ? REMOTE_TOKEN_TTL_MS : REMOTE_TOKEN_FAIL_TTL_MS;
    if (Date.now() - cached.fetchedAt < ttl) {
      return cached;
    }
    // Stale-while-revalidate: serve last successful snapshot immediately while refreshing silently
    if (cached.ok) {
      void refreshRemoteHostTokens(target);
      return cached;
    }
  }
  return refreshRemoteHostTokens(target);
}

export async function fetchAllRemoteTokenEvents(
  targets: RemoteTokenTarget[],
): Promise<{ events: RawTokenEvent[]; sources: string[]; succeededHosts: number }> {
  const settled = await Promise.all(targets.map((t) => fetchRemoteHostTokens(t)));
  const events: RawTokenEvent[] = [];
  const sourceSet = new Set<string>();
  let succeededHosts = 0;

  for (const res of settled) {
    if (res.ok) succeededHosts += 1;
    for (const s of res.sources) sourceSet.add(s);
    for (const ev of res.events) events.push(ev);
  }
  return { events, sources: Array.from(sourceSet), succeededHosts };
}

export function warmupRemoteTokenEvents(targets: RemoteTokenTarget[]): void {
  for (const t of targets) {
    const cached = remoteTokenCache.get(t.serverId);
    const ttl = cached?.ok ? REMOTE_TOKEN_TTL_MS : REMOTE_TOKEN_FAIL_TTL_MS;
    if (!cached || Date.now() - cached.fetchedAt >= ttl) {
      void refreshRemoteHostTokens(t);
    }
  }
}
