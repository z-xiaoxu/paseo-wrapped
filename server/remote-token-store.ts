import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type HostRawData,
  type RawPromptEvent,
  type RawSkillEvent,
  type RawToolEvent,
  type RawTurnInterval,
  normalizeAgentLabel,
  normalizeProviderFamily,
  prettifyModelName,
} from "./aggregator";
import type { RawTokenEvent } from "./token-store";

export interface RemoteSshTarget {
  serverId: string;
  label: string;
  targetDescription: string;
}

export interface RemoteSshHostResult {
  serverId: string;
  tokensOk: boolean;
  stale: boolean;
  events: RawTokenEvent[];
  sources: string[];
  activity: HostRawData | null;
}

interface RemoteSshCacheEntry {
  fetchedAt: number;
  lastSuccessAt: number | null;
  tokensOk: boolean;
  events: RawTokenEvent[];
  sources: string[];
  activity: HostRawData | null;
}

const remoteSshCache = new Map<string, RemoteSshCacheEntry>();
const remoteSshInFlight = new Map<string, Promise<RemoteSshCacheEntry>>();
const activeSshChildren = new Set<ChildProcess>();
let diskCacheLoaded = false;
let stopped = false;

const REMOTE_SSH_TTL_MS = 5 * 60_000;
const REMOTE_SSH_FAIL_TTL_MS = 30_000;
// Stay strictly under Paseo's 30s default plugin RPC timeout.
const SSH_TIMEOUT_MS = 22_000;

const SSH_TARGET_RE =
  /^ssh:\/\/(?:\[([0-9a-fA-F:]+)\]|([A-Za-z0-9._@-]+?))(?::(\d{1,5}))?(?:\s|$|\/)/;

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

function getLocalRemoteCachePath(): { dir: string; file: string } {
  const dir = path.join(os.homedir(), ".cache");
  return { dir, file: path.join(dir, "paseo-wrapped-remote-cache-v1.json") };
}

function loadLocalDiskCacheOnce(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  const { file } = getLocalRemoteCachePath();
  try {
    if (!fs.existsSync(file)) return;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      v?: number;
      hosts?: Record<string, RemoteSshCacheEntry>;
    };
    if (parsed && parsed.v === 1 && parsed.hosts && typeof parsed.hosts === "object") {
      for (const [serverId, entry] of Object.entries(parsed.hosts)) {
        if (entry && entry.lastSuccessAt && Array.isArray(entry.events)) {
          // Mark loaded entries as stale (fetchedAt = 0) so first All Hosts click returns
          // instantly (<20ms) while silently refreshing fresh data in the background.
          remoteSshCache.set(serverId, { ...entry, fetchedAt: 0 });
        }
      }
    }
  } catch {
    // Ignore corrupt cache file; rebuild cleanly on next fetch
  }
}

function saveLocalDiskCache(): void {
  const { dir, file } = getLocalRemoteCachePath();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const hosts: Record<string, RemoteSshCacheEntry> = {};
    for (const [serverId, entry] of remoteSshCache.entries()) {
      if (entry.lastSuccessAt !== null) {
        hosts[serverId] = entry;
      }
    }
    const tmp = `${file}.tmp.${process.pid}.${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, hosts }), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // Ignore read-only filesystem errors
  }
}

// Self-contained async Node script executed over stdin on SSH-connected Paseo daemons.
// In ONE SSH call it fetches both:
// 1. CLI token logs (incremental per-file cache at ~/.cache/paseo-wrapped-token-cache-v2.json, 0600,
//    supporting Codex .jsonl.zst streaming decompression + Claude dedup)
// 2. Complete Paseo SQLite activity (read-only node:sqlite on $PASEO_HOME/paseo.db + agents/)
//    with zero pagination truncation and ~2ms query time.
const REMOTE_COMBINED_SCRIPT = String.raw`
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

function readRemotePaseoActivity() {
  try {
    const sqlite = require("node:sqlite");
    if (!sqlite || !sqlite.DatabaseSync) return null;
    const paseoHome = (process.env.PASEO_HOME && process.env.PASEO_HOME.trim()) || path.join(home, ".paseo");
    const dbPath = path.join(paseoHome, "paseo.db");
    if (!fs.existsSync(dbPath)) return null;

    const agents = new Map();
    const agentsRoot = path.join(paseoHome, "agents");
    if (fs.existsSync(agentsRoot)) {
      try {
        for (const dir of fs.readdirSync(agentsRoot, { withFileTypes: true })) {
          if (!dir.isDirectory()) continue;
          const sub = path.join(agentsRoot, dir.name);
          let files;
          try { files = fs.readdirSync(sub); } catch { continue; }
          for (const f of files) {
            if (!f.endsWith(".json")) continue;
            try {
              const p = JSON.parse(fs.readFileSync(path.join(sub, f), "utf8"));
              if (!p || !p.id) continue;
              const cwd = typeof p.cwd === "string" ? p.cwd.replace(/[\\/]+$/, "") : "";
              const base = cwd ? (cwd === home.replace(/[\\/]+$/, "") ? "~ (Home)" : (path.basename(cwd) || cwd)) : "default";
              agents.set(p.id, {
                provider: p.provider || "unknown",
                model: (p.config && p.config.model) || "",
                title: (p.title && p.title.trim()) || ("Agent " + p.id.slice(0, 8)),
                project: base,
              });
            } catch {}
          }
        }
      } catch {}
    }

    const SKILL_RE = /[/\\]skills[/\\]([a-zA-Z0-9_.-]+)[/\\]SKILL\.md/g;
    const DESTRUCTIVE_RE = /^\s*(rm|mv|cp|find|ls|chmod|chown|git)\b/i;
    const WRITE_TOOLS = new Set(["write_file","edit_file","delete_file","apply_patch","replace_file_content","multi_replace_file_content","write","edit","multiedit"]);
    const BUILTIN_EXACT = new Set(["shell","bash","terminal","exec","exec_command","run_command","read_file","view_file","edit_file","write_file","delete_file","apply_patch","replace_file_content","multi_replace_file_content","list_dir","glob","grep","grep_search","find_by_name","web_search","search_web","web_fetch","fetch_url","update_steps","manage_task","todo_write","todowrite","todoread","agent_finished","agent_message","request_user_input_async","ask_question","sleep","schedule","heartbeat","sub-agent","subagent","invoke_subagent","send_message","manage_subagents","define_subagent","run_workflow","codemode","cua_repl.js","read","write","edit","multiedit","ls","task"]);
    function isBuiltin(name) {
      const t = (name || "").trim().toLowerCase();
      if (!t || BUILTIN_EXACT.has(t)) return true;
      return t.startsWith("run_command ") || t.startsWith("run_command·") || t.startsWith("schedule ") || t.startsWith("schedule·") || t.startsWith("shell ") || t.startsWith("bash ");
    }

    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const prompts = [];
    const turns = [];
    const tools = [];
    const skills = [];
    const titleList = [];
    const titleIdxMap = new Map();
    function internTitle(s) {
      let i = titleIdxMap.get(s);
      if (i === undefined) { i = titleList.length; titleList.push(s); titleIdxMap.set(s, i); }
      return i;
    }

    try {
      const scopeRows = db.prepare("SELECT id, agent_id, subagent_id FROM timeline_scopes").all();
      const scopes = new Map();
      for (const s of scopeRows) scopes.set(s.id, { agentId: s.agent_id, isSub: s.subagent_id !== null });

      const rows = db.prepare(
        "SELECT scope_id, turn_id, item_type," +
        " json_extract(row, '$.timestamp') AS ts," +
        " json_extract(row, '$.provider') AS prov," +
        " CASE WHEN item_type = 'provider_switch' THEN json_extract(row, '$.item.toModel') WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.name') ELSE NULL END AS extra," +
        " CASE WHEN item_type = 'provider_switch' THEN json_extract(row, '$.item.fromModel') ELSE NULL END AS from_model," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.status') ELSE NULL END AS tool_status," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.mcp.server') ELSE NULL END AS mcp_server," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.mcp.tool') ELSE NULL END AS mcp_tool," +
        " CASE WHEN item_type = 'tool_call' THEN COALESCE(json_extract(row, '$.item.detail.filePath'), json_extract(row, '$.item.detail.path')) ELSE NULL END AS tool_path," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.detail.command') ELSE NULL END AS tool_cmd" +
        " FROM timeline_rows WHERE retired_by IS NULL ORDER BY scope_id, seq_start"
      ).all();

      const firstFrom = new Map();
      for (const r of rows) {
        if (r.item_type === "provider_switch" && !firstFrom.has(r.scope_id) && r.from_model) {
          firstFrom.set(r.scope_id, r.from_model);
        }
      }

      let curScope = null;
      let curModel = "";
      let turnBounds = new Map();
      let untagged = null;
      const MAX_GAP = 15 * 60000;

      function flushScope(sid) {
        if (sid === null) return;
        const sc = scopes.get(sid);
        if (!sc) return;
        if (untagged) {
          turns.push([untagged.s, untagged.e, sc.agentId, untagged.p, untagged.m]);
          untagged = null;
        }
        for (const tb of turnBounds.values()) {
          turns.push([tb.s, tb.e, sc.agentId, tb.p, tb.m]);
        }
        turnBounds = new Map();
      }

      for (const r of rows) {
        if (r.scope_id !== curScope) {
          flushScope(curScope);
          curScope = r.scope_id;
          const sc0 = scopes.get(curScope);
          const m0 = sc0 ? agents.get(sc0.agentId) : null;
          curModel = firstFrom.get(curScope) || (m0 && m0.model) || "";
        }
        const sc = scopes.get(r.scope_id);
        if (!sc || !r.ts) continue;
        const tsMs = Date.parse(r.ts);
        if (!Number.isFinite(tsMs)) continue;

        const meta = agents.get(sc.agentId);
        if (r.item_type === "provider_switch" && r.extra) curModel = r.extra;
        if (r.item_type === "tool_call") {
          if (r.mcp_server && r.mcp_tool) {
            tools.push([tsMs, r.mcp_server + "." + r.mcp_tool, 1]);
          } else if (r.extra && !isBuiltin(r.extra)) {
            tools.push([tsMs, r.extra, 0]);
          }
          if (r.tool_status !== "failed") {
            const tn = (r.extra || "").trim().toLowerCase();
            if (!WRITE_TOOLS.has(tn)) {
              const found = new Set();
              if (r.tool_path && r.tool_path.includes("SKILL.md")) {
                SKILL_RE.lastIndex = 0;
                let m;
                while ((m = SKILL_RE.exec(r.tool_path)) !== null) if (m[1]) found.add(m[1]);
              }
              if (r.tool_cmd && r.tool_cmd.includes("SKILL.md") && !DESTRUCTIVE_RE.test(r.tool_cmd)) {
                SKILL_RE.lastIndex = 0;
                let m;
                while ((m = SKILL_RE.exec(r.tool_cmd)) !== null) if (m[1]) found.add(m[1]);
              }
              for (const sk of found) skills.push([tsMs, sk, sc.agentId]);
            }
          }
        }

        const rawProv = r.prov || (meta && meta.provider) || "unknown";
        const rawMod = curModel || (meta && meta.model) || "";

        if (r.item_type === "user_message" && !sc.isSub) {
          prompts.push([
            tsMs,
            sc.agentId,
            internTitle((meta && meta.title) || ("Agent " + sc.agentId.slice(0, 8))),
            rawProv,
            rawMod,
            (meta && meta.project) || "default",
          ]);
        }

        if (r.turn_id) {
          const ex = turnBounds.get(r.turn_id);
          if (!ex) turnBounds.set(r.turn_id, { s: tsMs, e: tsMs, p: rawProv, m: rawMod });
          else { if (tsMs < ex.s) ex.s = tsMs; if (tsMs > ex.e) ex.e = tsMs; }
        } else if (r.item_type === "user_message") {
          if (untagged) turns.push([untagged.s, untagged.e, sc.agentId, untagged.p, untagged.m]);
          untagged = { s: tsMs, e: tsMs, p: rawProv, m: rawMod };
        } else if (untagged) {
          if (tsMs - untagged.e <= MAX_GAP) untagged.e = tsMs;
          else {
            turns.push([untagged.s, untagged.e, sc.agentId, untagged.p, untagged.m]);
            untagged = null;
          }
        }
      }
      flushScope(curScope);
    } finally {
      db.close();
    }
    return { titles: titleList, prompts, turns, tools, skills };
  } catch {
    return null;
  }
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

  const activity = readRemotePaseoActivity();
  process.stdout.write(JSON.stringify({
    sources: Array.from(sources),
    events: Array.from(merged.values()),
    activity,
  }));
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
        reject(new Error(`SSH remote sync timed out for ${host}`));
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
        reject(new Error(`SSH remote sync exited ${code} for ${host}: ${stderr}`));
      }
    });

    child.stdin.end(REMOTE_COMBINED_SCRIPT);
  });
}

interface RawRemoteActivityPayload {
  titles: string[];
  prompts: Array<[number, string, number, string, string, string]>;
  turns: Array<[number, number, string, string, string]>;
  tools: Array<[number, string, number]>;
  skills: Array<[number, string, string]>;
}

function hydrateRemoteActivity(
  serverId: string,
  hostLabel: string,
  raw: RawRemoteActivityPayload | null | undefined,
): HostRawData | null {
  if (!raw || !Array.isArray(raw.prompts)) return null;
  const titles = Array.isArray(raw.titles) ? raw.titles : [];

  const prompts: RawPromptEvent[] = [];
  for (const [tsMs, agentId, titleIdx, rawProv, rawMod, projectBase] of raw.prompts) {
    const agentLabel = normalizeAgentLabel(rawProv);
    const providerFamily = normalizeProviderFamily(rawProv);
    const model = prettifyModelName(rawMod, providerFamily);
    const project = projectBase ? `${projectBase} (${hostLabel})` : hostLabel;
    prompts.push({
      tsMs,
      agentKey: `${serverId}:${agentId}`,
      agentId,
      serverId,
      hostLabel,
      title: titles[titleIdx] ?? `Agent ${agentId.slice(0, 8)}`,
      agentLabel,
      providerFamily,
      model,
      project,
    });
  }

  const turns: RawTurnInterval[] = [];
  for (const [startMs, endMs, agentId, rawProv, rawMod] of raw.turns ?? []) {
    const agentLabel = normalizeAgentLabel(rawProv);
    const providerFamily = normalizeProviderFamily(rawProv);
    const model = prettifyModelName(rawMod, providerFamily);
    turns.push({
      startMs,
      endMs,
      agentKey: `${serverId}:${agentId}`,
      agentLabel,
      providerFamily,
      model,
    });
  }

  const tools: RawToolEvent[] = [];
  for (const [tsMs, name, isMcpFlag] of raw.tools ?? []) {
    tools.push({ tsMs, name, isMcp: isMcpFlag === 1 });
  }

  const skills: RawSkillEvent[] = [];
  for (const [tsMs, name, agentId] of raw.skills ?? []) {
    skills.push({ tsMs, name, agentKey: `${serverId}:${agentId}` });
  }

  return { serverId, hostLabel, prompts, turns, tools, skills };
}

function refreshRemoteSshHost(target: RemoteSshTarget): Promise<RemoteSshCacheEntry> {
  const existing = remoteSshInFlight.get(target.serverId);
  if (existing) return existing;

  const task = (async (): Promise<RemoteSshCacheEntry> => {
    const parsedTarget = parseSshTarget(target.targetDescription);
    if (!parsedTarget) {
      const miss: RemoteSshCacheEntry = {
        fetchedAt: Date.now(),
        lastSuccessAt: null,
        tokensOk: false,
        events: [],
        sources: [],
        activity: null,
      };
      remoteSshCache.set(target.serverId, miss);
      return miss;
    }

    try {
      const raw = await runSshNodeScript(parsedTarget.host, parsedTarget.port);
      const payload = JSON.parse(raw) as {
        sources?: string[];
        events?: Array<[number, string, string, string, number, number, number, number]>;
        activity?: RawRemoteActivityPayload | null;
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

      const activity = hydrateRemoteActivity(target.serverId, target.label, payload.activity);
      const now = Date.now();
      const entry: RemoteSshCacheEntry = {
        fetchedAt: now,
        lastSuccessAt: now,
        tokensOk: true,
        events,
        sources: Array.isArray(payload.sources) ? payload.sources : [],
        activity,
      };
      remoteSshCache.set(target.serverId, entry);
      saveLocalDiskCache();
      return entry;
    } catch (err) {
      console.error(`[paseo-wrapped] remote SSH sync failed for ${target.label}:`, err);
      const prev = remoteSshCache.get(target.serverId);
      if (prev && prev.lastSuccessAt !== null) {
        const kept: RemoteSshCacheEntry = {
          ...prev,
          fetchedAt: Date.now() - REMOTE_SSH_TTL_MS + REMOTE_SSH_FAIL_TTL_MS,
          tokensOk: false,
        };
        remoteSshCache.set(target.serverId, kept);
        return kept;
      }
      const failed: RemoteSshCacheEntry = {
        fetchedAt: Date.now(),
        lastSuccessAt: null,
        tokensOk: false,
        events: [],
        sources: [],
        activity: null,
      };
      remoteSshCache.set(target.serverId, failed);
      return failed;
    }
  })().finally(() => {
    remoteSshInFlight.delete(target.serverId);
  });

  remoteSshInFlight.set(target.serverId, task);
  return task;
}

async function fetchRemoteSshHost(target: RemoteSshTarget): Promise<RemoteSshHostResult> {
  loadLocalDiskCacheOnce();
  const cached = remoteSshCache.get(target.serverId);
  if (cached) {
    const ttl = cached.tokensOk ? REMOTE_SSH_TTL_MS : REMOTE_SSH_FAIL_TTL_MS;
    if (cached.fetchedAt > 0 && Date.now() - cached.fetchedAt < ttl) {
      return {
        serverId: target.serverId,
        tokensOk: cached.tokensOk || cached.lastSuccessAt !== null,
        stale: !cached.tokensOk && cached.lastSuccessAt !== null,
        events: cached.events,
        sources: cached.sources,
        activity: cached.activity,
      };
    }
    if (cached.lastSuccessAt !== null) {
      // Stale-while-revalidate (works across plugin restarts via local disk cache):
      // return immediately (<20ms) while refreshing silently over SSH in the background.
      if (!stopped) void refreshRemoteSshHost(target);
      return {
        serverId: target.serverId,
        tokensOk: true,
        stale: true,
        events: cached.events,
        sources: cached.sources,
        activity: cached.activity,
      };
    }
  }
  const fresh = await refreshRemoteSshHost(target);
  return {
    serverId: target.serverId,
    tokensOk: fresh.tokensOk || fresh.lastSuccessAt !== null,
    stale: !fresh.tokensOk && fresh.lastSuccessAt !== null,
    events: fresh.events,
    sources: fresh.sources,
    activity: fresh.activity,
  };
}

export async function fetchAllRemoteSshData(
  targets: RemoteSshTarget[],
): Promise<Map<string, RemoteSshHostResult>> {
  const settled = await Promise.all(targets.map((t) => fetchRemoteSshHost(t)));
  const byHost = new Map<string, RemoteSshHostResult>();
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
  remoteSshInFlight.clear();
}

export function resetRemoteTokenLifecycle(): void {
  stopped = false;
}
