import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BUILTIN_TOOL_EXACT,
  type HostRawData,
  type RawPromptEvent,
  type RawSkillEvent,
  type RawToolEvent,
  type RawTurnInterval,
  normalizeAgentLabel,
  normalizeProviderFamily,
  prettifyModelName,
} from "./aggregator";
import { hydrateTokenEvents, type RawTokenEvent } from "./token-store";
import { scanUsage, type TokenBucket } from "./usage-scanner";
import { createSkillCollector, extractSkillNamesFromToolDetail } from "./skill-reads";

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
  lastRefreshOk: boolean;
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
  return { dir, file: path.join(dir, "paseo-wrapped-remote-cache-v3.json") };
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
    if (parsed && parsed.v === 3 && parsed.hosts && typeof parsed.hosts === "object") {
      for (const [serverId, entry] of Object.entries(parsed.hosts)) {
        if (entry && entry.lastSuccessAt && Array.isArray(entry.events)) {
          // Mark loaded entries as stale (fetchedAt = 0) so first All Hosts click returns
          // instantly (<20ms) while silently refreshing fresh data in the background.
          remoteSshCache.set(serverId, { ...entry, fetchedAt: 0, lastRefreshOk: false });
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
    fs.writeFileSync(tmp, JSON.stringify({ v: 3, hosts }), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // Ignore read-only filesystem errors
  }
}

// Serialize the same self-contained parsers used locally. Only aggregate statistics cross SSH.
const REMOTE_COMBINED_SCRIPT = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const home = require("node:os").homedir();
const scan = ${scanUsage.toString()};
const extract = ${extractSkillNamesFromToolDetail.toString()};
const makeSkills = ${createSkillCollector.toString()};

function readRemotePaseoActivity(reads) {
  try {
    const sqlite = require("node:sqlite");
    if (!sqlite || !sqlite.DatabaseSync) return null;
    const paseoHome = (process.env.PASEO_HOME && process.env.PASEO_HOME.trim()) || path.join(home, ".paseo");
    const dbPath = path.join(paseoHome, "paseo.db");
    if (!fs.existsSync(dbPath)) return null;

    const agents = new Map();
    const skillCollector = makeSkills(extract);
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
              skillCollector.register(p);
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

    const BUILTIN_EXACT = new Set(${JSON.stringify(Array.from(BUILTIN_TOOL_EXACT))});
    function isBuiltin(name) {
      const t = (name || "").trim().toLowerCase();
      if (!t || BUILTIN_EXACT.has(t)) return true;
      return t.startsWith("run_command ") || t.startsWith("run_command·") || t.startsWith("schedule ") || t.startsWith("schedule·") || t.startsWith("shell ") || t.startsWith("bash ");
    }

    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const prompts = [];
    const turns = [];
    const tools = [];
    const scoped = new Set();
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
      for (const s of scopeRows) {
        scoped.add(s.agent_id);
        scopes.set(s.id, { agentId: s.agent_id, isSub: s.subagent_id !== null });
      }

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
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.detail.command') ELSE NULL END AS tool_cmd," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.callId') END AS call_id," +
        " CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.detail.exitCode') END AS exit_code," +
        " CASE WHEN item_type = 'tool_call' AND json_extract(row, '$.item.name') = 'skill'" +
        " THEN substr(json_extract(row, '$.item.detail.output'), 1, 256) END AS skill_output" +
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
          skillCollector.timeline(
            sc.agentId, r.call_id, tsMs, r.tool_status, r.extra, r.tool_path,
            r.tool_cmd, r.exit_code, r.skill_output,
          );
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
    return { titles: titleList, prompts, turns, tools, skills: skillCollector.finish(scoped, reads) };
  } catch {
    return null;
  }
}

(async () => {
  const { events, reads } = await scan(require, extract);
  const activity = readRemotePaseoActivity(reads);
  process.stdout.write(JSON.stringify({ events, activity }));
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

function toHostResult(
  serverId: string,
  entry: RemoteSshCacheEntry,
  staleOverride?: boolean,
): RemoteSshHostResult {
  const hasData = entry.lastSuccessAt !== null;
  return {
    serverId,
    tokensOk: hasData,
    stale: hasData && (staleOverride ?? !entry.lastRefreshOk),
    events: entry.events,
    sources: entry.sources,
    activity: entry.activity,
  };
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
        lastRefreshOk: false,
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
        events: TokenBucket[];
        activity?: RawRemoteActivityPayload | null;
      };
      const events = hydrateTokenEvents(payload.events);
      const activity = hydrateRemoteActivity(target.serverId, target.label, payload.activity);
      const now = Date.now();
      const entry: RemoteSshCacheEntry = {
        fetchedAt: now,
        lastSuccessAt: now,
        lastRefreshOk: true,
        events,
        sources: Array.from(new Set(events.map((event) => event.agentLabel))),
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
          fetchedAt: Date.now(),
          lastRefreshOk: false,
        };
        remoteSshCache.set(target.serverId, kept);
        return kept;
      }
      const failed: RemoteSshCacheEntry = {
        fetchedAt: Date.now(),
        lastSuccessAt: null,
        lastRefreshOk: false,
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
    const ttl = cached.lastRefreshOk ? REMOTE_SSH_TTL_MS : REMOTE_SSH_FAIL_TTL_MS;
    if (cached.fetchedAt > 0 && Date.now() - cached.fetchedAt < ttl) {
      return toHostResult(target.serverId, cached);
    }
    if (cached.lastSuccessAt !== null) {
      // Stale-while-revalidate (works across plugin restarts via local disk cache and after transient failures):
      // return immediately (<20ms) while refreshing silently over SSH in the background.
      if (!stopped) void refreshRemoteSshHost(target);
      return toHostResult(target.serverId, cached, true);
    }
  }
  const fresh = await refreshRemoteSshHost(target);
  return toHostResult(target.serverId, fresh);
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
