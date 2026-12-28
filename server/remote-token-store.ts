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

// Self-contained read-only Node script executed over stdin on SSH-connected Paseo daemons.
// Compacts CLI token logs into 30-minute buckets per (agentLabel, providerHint, rawModel)
// so transfer payload stays tiny (~10-40 KB) with zero accuracy loss across all timezones.
const REMOTE_TOKEN_SCRIPT = String.raw`
const fs = require("fs");
const os = require("os");
const path = require("path");

const home = os.homedir();
const buckets = new Map();
const sources = new Set();

function addEv(tsMs, agentLabel, providerHint, rawModel, inU, cr, out, rsn) {
  if (!Number.isFinite(tsMs)) return;
  if (inU + cr + out <= 0) return;
  const slot = Math.floor(tsMs / 1800000) * 1800000;
  const key = slot + "\0" + agentLabel + "\0" + providerHint + "\0" + (rawModel || "");
  let cur = buckets.get(key);
  if (!cur) {
    cur = [slot, agentLabel, providerHint, rawModel || "", 0, 0, 0, 0];
    buckets.set(key, cur);
  }
  cur[4] += inU;
  cur[5] += cr;
  cur[6] += out;
  cur[7] += rsn;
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

// 1. Antigravity CLI transcripts
const agyRoot = path.join(home, ".gemini", "antigravity-cli", "brain");
if (fs.existsSync(agyRoot)) {
  try {
    for (const e of fs.readdirSync(agyRoot, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(agyRoot, e.name, ".system_generated", "logs", "transcript.jsonl");
      if (!fs.existsSync(p)) continue;
      let txt;
      try { txt = fs.readFileSync(p, "utf8"); } catch { continue; }
      let hit = false;
      for (const line of txt.split("\n")) {
        if (!line || !line.includes("input_tokens")) continue;
        try {
          const o = JSON.parse(line);
          if (typeof o.input_tokens !== "number" && typeof o.output_tokens !== "number") continue;
          if (!o.created_at) continue;
          const tsMs = Date.parse(o.created_at);
          const inU = Math.max(0, Math.round(o.input_tokens || 0));
          const cr = Math.max(0, Math.round(o.cache_read_tokens || 0));
          const out = Math.max(0, Math.round(o.output_tokens || 0));
          if (inU + cr + out > 0) {
            hit = true;
            addEv(tsMs, "Antigravity", "Gemini", o.model || "", inU, cr, out, 0);
          }
        } catch {}
      }
      if (hit) sources.add("Antigravity");
    }
  } catch {}
}

// 2. Codex sessions & archived sessions
const codexFiles = [];
walk(path.join(home, ".codex", "sessions"), codexFiles, 5);
walk(path.join(home, ".codex", "archived_sessions"), codexFiles, 5);
for (const f of codexFiles) {
  let txt;
  try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
  let curModel = "";
  let prev = null;
  let hit = false;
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
      const inU = Math.max(0, dIn - dCr);
      hit = true;
      addEv(Date.parse(o.timestamp), "Codex", "Codex", curModel, inU, dCr, dOut, dRsn);
    } catch {}
  }
  if (hit) sources.add("Codex");
}

// 3. Pi sessions
const piFiles = [];
walk(path.join(home, ".pi", "agent", "sessions"), piFiles, 5);
for (const f of piFiles) {
  let txt;
  try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
  let hit = false;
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
      if (inU + cr + out > 0) {
        hit = true;
        addEv(Date.parse(o.timestamp), "Pi", "Pi", (o.message && o.message.model) || "", inU, cr, out, rsn);
      }
    } catch {}
  }
  if (hit) sources.add("Pi");
}

// 4. Claude Code sessions
const claudeFiles = [];
walk(path.join(home, ".claude", "projects"), claudeFiles, 5);
for (const f of claudeFiles) {
  let txt;
  try { txt = fs.readFileSync(f, "utf8"); } catch { continue; }
  let hit = false;
  for (const line of txt.split("\n")) {
    if (!line || !line.includes('"usage"')) continue;
    try {
      const o = JSON.parse(line);
      const u = o.message && o.message.usage;
      if (!u || !o.timestamp) continue;
      const inU = Math.max(0, Math.round((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)));
      const cr = Math.max(0, Math.round(u.cache_read_input_tokens || 0));
      const out = Math.max(0, Math.round(u.output_tokens || 0));
      if (inU + cr + out > 0) {
        hit = true;
        addEv(Date.parse(o.timestamp), "Claude Code", "Claude", (o.message && o.message.model) || "", inU, cr, out, 0);
      }
    } catch {}
  }
  if (hit) sources.add("Claude Code");
}

process.stdout.write(JSON.stringify({ sources: Array.from(sources), events: Array.from(buckets.values()) }));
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

async function fetchRemoteHostTokens(target: RemoteTokenTarget): Promise<RemoteTokenCacheEntry> {
  const cached = remoteTokenCache.get(target.serverId);
  if (cached) {
    const ttl = cached.ok ? REMOTE_TOKEN_TTL_MS : REMOTE_TOKEN_FAIL_TTL_MS;
    if (Date.now() - cached.fetchedAt < ttl) {
      return cached;
    }
  }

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
