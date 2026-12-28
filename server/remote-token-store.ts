import { type ChildProcess, spawn } from "node:child_process";
import { normalizeProviderFamily, prettifyModelName } from "./aggregator";
import type { RawTokenEvent } from "./token-store";

export interface RemoteTokenTarget {
  serverId: string;
  label: string;
  targetDescription: string;
}

export interface RemoteTokenHostResult {
  serverId: string;
  ok: boolean;
  stale: boolean;
  events: RawTokenEvent[];
  sources: string[];
}

interface RemoteTokenCacheEntry {
  fetchedAt: number;
  lastSuccessAt: number | null;
  ok: boolean;
  events: RawTokenEvent[];
  sources: string[];
}

const remoteTokenCache = new Map<string, RemoteTokenCacheEntry>();
const remoteTokenInFlight = new Map<string, Promise<RemoteTokenCacheEntry>>();
const activeSshChildren = new Set<ChildProcess>();
let stopped = false;

const REMOTE_TOKEN_TTL_MS = 5 * 60_000;
const REMOTE_TOKEN_FAIL_TTL_MS = 30_000;
// Stay strictly under Paseo's 30s default plugin RPC timeout.
const SSH_TIMEOUT_MS = 22_000;

const SSH_TARGET_RE = /^ssh:\/\/(?:\[([0-9a-fA-F:]+)\]|([A-Za-z0-9._@-]+?))(?::(\d{1,5}))?(?:\s|$|\/)/;

function parseSshTarget(targetDescription: string): { host: string; port: string | null } | null {
  const m = SSH_TARGET_RE.exec(targetDescription.trim());
  if (!m) return null;
  const host = m[1] || m[2];
  if (!host || host.startsWith("-")) return null;
  const port = m[3] ?? null;
  if (port !== null) {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  }
  return { host, port };
}

// Self-contained async streaming Node script executed over stdin on SSH-connected Paseo daemons.
// - Supports Codex .jsonl.zst (via Node's built-in zlib.createZstdDecompress) & streaming readline
// - Deduplicates Claude Code streaming usage rows by requestId / message.id
// - Stores a private incremental per-file cache (~/.cache/paseo-wrapped-token-cache-v2.json, 0600)
//   with NO shared /tmp fallback
const REMOTE_TOKEN_SCRIPT = String.raw`
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const zlib = require("zlib");

const home = os.homedir();
const cacheDir = path.join(home, ".cache");
const cachePath = path.join(cacheDir, "paseo-wrapped-token-cache-v2.json");
const hasZstd = typeof zlib.createZstdDecompress === "function";

function loadCache() {
  try {
    if (!fs.existsSync(cachePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (parsed && parsed.v === 2 && parsed.files && typeof parsed.files === "object") {
      return parsed.files;
    }
  } catch {}
  return {};
}

function saveCache(files) {
  try {
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    const tmp = cachePath + ".tmp." + process.pid + "." + Math.random().toString(36).slice(2);
    fs.writeFileSync(tmp, JSON.stringify({ v: 2, files }), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, cachePath);
  } catch {}
}

function walk(dir, suffixes, out, depth) {
  if (depth < 0 || !fs.existsSync(dir)) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, suffixes, out, depth - 1);
    else if (e.isFile() && suffixes.some((s) => e.name.endsWith(s))) out.push(full);
  }
}

async function forEachLine(filePath, onLine) {
  const isZst = filePath.endsWith(".zst");
  if (isZst && !hasZstd) return;
  const fileStream = fs.createReadStream(filePath);
  const input = isZst ? fileStream.pipe(zlib.createZstdDecompress()) : fileStream;
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (line) onLine(line);
    }
  } catch {} finally {
    rl.close();
    fileStream.destroy();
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

async function parseAntigravity(fp) {
  const fb = makeFileBuckets();
  await forEachLine(fp, (line) => {
    if (!line.includes("input_tokens")) return;
    try {
      const o = JSON.parse(line);
      if (typeof o.input_tokens !== "number" && typeof o.output_tokens !== "number") return;
      if (!o.created_at) return;
      const inU = Math.max(0, Math.round(o.input_tokens || 0));
      const cr = Math.max(0, Math.round(o.cache_read_tokens || 0));
      const out = Math.max(0, Math.round(o.output_tokens || 0));
      if (inU + cr + out > 0) fb.add(Date.parse(o.created_at), "Antigravity", "Gemini", o.model || "", inU, cr, out, 0);
    } catch {}
  });
  return fb.values();
}

async function parseCodex(fp) {
  const fb = makeFileBuckets();
  let curModel = "";
  let prev = null;
  await forEachLine(fp, (line) => {
    if (line.includes('"turn_context"') || line.includes('"session_meta"')) {
      try {
        const o = JSON.parse(line);
        if (o.payload && o.payload.model) curModel = o.payload.model;
      } catch {}
      return;
    }
    if (!line.includes('"token_count"')) return;
    try {
      const o = JSON.parse(line);
      if (o.type !== "event_msg" || !o.payload || o.payload.type !== "token_count") return;
      const tot = o.payload.info && o.payload.info.total_token_usage;
      if (!tot || !o.timestamp) return;
      const tsMs = Date.parse(o.timestamp);
      if (!Number.isFinite(tsMs)) return;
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
      if (dIn === 0 && dCr === 0 && dOut === 0) return;
      fb.add(tsMs, "Codex", "Codex", curModel, Math.max(0, dIn - dCr), dCr, dOut, dRsn);
    } catch {}
  });
  return fb.values();
}

async function parsePi(fp) {
  const fb = makeFileBuckets();
  await forEachLine(fp, (line) => {
    if (!line.includes('"usage"')) return;
    try {
      const o = JSON.parse(line);
      const u = o.message && o.message.usage;
      if (!u || !o.timestamp) return;
      const inU = Math.max(0, Math.round((u.input || 0) + (u.cacheWrite || 0)));
      const cr = Math.max(0, Math.round(u.cacheRead || 0));
      const out = Math.max(0, Math.round(u.output || 0));
      const rsn = Math.max(0, Math.round(u.reasoning || 0));
      if (inU + cr + out > 0) fb.add(Date.parse(o.timestamp), "Pi", "Pi", (o.message && o.message.model) || "", inU, cr, out, rsn);
    } catch {}
  });
  return fb.values();
}

async function parseClaude(fp) {
  const keyed = new Map();
  const unkeyed = [];
  await forEachLine(fp, (line) => {
    if (!line.includes('"usage"')) return;
    try {
      const o = JSON.parse(line);
      const u = o.message && o.message.usage;
      if (!u || !o.timestamp) return;
      const tsMs = Date.parse(o.timestamp);
      if (!Number.isFinite(tsMs)) return;
      const inU = Math.max(0, Math.round((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)));
      const cr = Math.max(0, Math.round(u.cache_read_input_tokens || 0));
      const out = Math.max(0, Math.round(u.output_tokens || 0));
      if (inU + cr + out <= 0) return;
      const rec = [tsMs, (o.message && o.message.model) || "", inU, cr, out];
      const dk = o.requestId ? ("r:" + o.requestId) : (o.message && o.message.id ? ("m:" + o.message.id) : null);
      if (dk) keyed.set(dk, rec);
      else unkeyed.push(rec);
    } catch {}
  });
  const fb = makeFileBuckets();
  for (const r of keyed.values()) fb.add(r[0], "Claude Code", "Claude", r[1], r[2], r[3], r[4], 0);
  for (const r of unkeyed) fb.add(r[0], "Claude Code", "Claude", r[1], r[2], r[3], r[4], 0);
  return fb.values();
}

(async () => {
  const cacheFiles = loadCache();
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

  const codexSuffixes = hasZstd ? [".jsonl", ".jsonl.zst"] : [".jsonl"];
  const codexFiles = [];
  walk(path.join(home, ".codex", "sessions"), codexSuffixes, codexFiles, 5);
  walk(path.join(home, ".codex", "archived_sessions"), codexSuffixes, codexFiles, 5);
  for (const p of codexFiles) targets.push({ p, src: "Codex", parse: parseCodex });

  const piFiles = [];
  walk(path.join(home, ".pi", "agent", "sessions"), [".jsonl"], piFiles, 5);
  for (const p of piFiles) targets.push({ p, src: "Pi", parse: parsePi });

  const claudeFiles = [];
  walk(path.join(home, ".claude", "projects"), [".jsonl"], claudeFiles, 5);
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
      entry = { m, s, src: item.src, b: await item.parse(item.p) };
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

  if (dirty) saveCache(cacheFiles);

  process.stdout.write(JSON.stringify({ sources: Array.from(sources), events: Array.from(merged.values()) }));
})();
`;

function runSshNodeScript(host: string, port: string | null): Promise<string> {
  return new Promise((resolve, reject) => {
    if (stopped) {
      reject(new Error("Plugin stopped"));
      return;
    }
    const args = [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=5",
      "-o",
      "ForwardAgent=no",
      "-o",
      "ForwardX11=no",
      "-o",
      "ClearAllForwardings=yes",
      ...(port ? ["-p", port] : []),
      "--",
      host,
      "node -",
    ];
    const child = spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"] });
    activeSshChildren.add(child);
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const cleanup = () => {
      activeSshChildren.delete(child);
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        child.kill("SIGKILL");
        reject(new Error(`SSH token scan timed out for ${host}`));
      }
    }, SSH_TIMEOUT_MS);

    child.stdin.on("error", () => {
      // Ignore EPIPE if SSH exits before reading full stdin
    });
    child.stdout.on("data", (buf: Buffer) => chunks.push(buf));
    child.stderr.on("data", (buf: Buffer) => errChunks.push(buf));
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(err);
      }
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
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
        lastSuccessAt: null,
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

      const now = Date.now();
      const entry: RemoteTokenCacheEntry = {
        fetchedAt: now,
        lastSuccessAt: now,
        ok: true,
        events,
        sources: Array.isArray(payload.sources) ? payload.sources : [],
      };
      remoteTokenCache.set(target.serverId, entry);
      return entry;
    } catch (err) {
      console.error(`[paseo-wrapped] remote token fetch failed for ${target.label}:`, err);
      const prev = remoteTokenCache.get(target.serverId);
      if (prev && prev.lastSuccessAt !== null) {
        const kept: RemoteTokenCacheEntry = {
          ...prev,
          fetchedAt: Date.now() - REMOTE_TOKEN_TTL_MS + REMOTE_TOKEN_FAIL_TTL_MS,
          ok: false,
        };
        remoteTokenCache.set(target.serverId, kept);
        return kept;
      }
      const failed: RemoteTokenCacheEntry = {
        fetchedAt: Date.now(),
        lastSuccessAt: null,
        ok: false,
        events: [],
        sources: [],
      };
      remoteTokenCache.set(target.serverId, failed);
      return failed;
    }
  })().finally(() => {
    // Always clear in-flight entry even on early returns (e.g. non-SSH targets).
    remoteTokenInFlight.delete(target.serverId);
  });

  remoteTokenInFlight.set(target.serverId, task);
  return task;
}

async function fetchRemoteHostTokens(target: RemoteTokenTarget): Promise<RemoteTokenHostResult> {
  const cached = remoteTokenCache.get(target.serverId);
  if (cached) {
    const ttl = cached.ok ? REMOTE_TOKEN_TTL_MS : REMOTE_TOKEN_FAIL_TTL_MS;
    if (Date.now() - cached.fetchedAt < ttl) {
      return {
        serverId: target.serverId,
        ok: cached.ok || cached.lastSuccessAt !== null,
        stale: !cached.ok && cached.lastSuccessAt !== null,
        events: cached.events,
        sources: cached.sources,
      };
    }
    if (cached.lastSuccessAt !== null) {
      if (!stopped) void refreshRemoteHostTokens(target);
      return {
        serverId: target.serverId,
        ok: true,
        stale: true,
        events: cached.events,
        sources: cached.sources,
      };
    }
  }
  const fresh = await refreshRemoteHostTokens(target);
  return {
    serverId: target.serverId,
    ok: fresh.ok || fresh.lastSuccessAt !== null,
    stale: !fresh.ok && fresh.lastSuccessAt !== null,
    events: fresh.events,
    sources: fresh.sources,
  };
}

export async function fetchAllRemoteTokenEvents(
  targets: RemoteTokenTarget[],
): Promise<Map<string, RemoteTokenHostResult>> {
  const settled = await Promise.all(targets.map((t) => fetchRemoteHostTokens(t)));
  const byHost = new Map<string, RemoteTokenHostResult>();
  for (const res of settled) {
    byHost.set(res.serverId, res);
  }
  return byHost;
}

export function stopRemoteTokenScans(): void {
  stopped = true;
  for (const child of activeSshChildren) {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
  activeSshChildren.clear();
  remoteTokenInFlight.clear();
}

export function resetRemoteTokenLifecycle(): void {
  stopped = false;
}
