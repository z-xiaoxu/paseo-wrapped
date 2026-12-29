import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  type HostRawData,
  type RawPromptEvent,
  type RawToolEvent,
  type RawTurnInterval,
  normalizeAgentLabel,
  normalizeProviderFamily,
  prettifyModelName,
} from "./aggregator";
import {
  type AgentSessions,
  type CliRead,
  createSkillCollector,
  extractSkillNamesFromToolDetail,
} from "./skill-reads";

interface SqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  close(): void;
}

type DatabaseSyncCtor = new (location: string, options?: { readOnly?: boolean }) => SqliteDatabase;

const requireNode = createRequire(path.join(os.homedir(), "package.json"));

function loadDatabaseSync(): DatabaseSyncCtor {
  const mod = requireNode("node:sqlite") as { DatabaseSync: DatabaseSyncCtor };
  return mod.DatabaseSync;
}

function getPaseoHome(): string {
  const fromEnv = process.env.PASEO_HOME?.trim();
  return fromEnv && fromEnv.length > 0 ? fromEnv : path.join(os.homedir(), ".paseo");
}

interface AgentMeta {
  provider: string;
  model: string;
  title: string;
  project: string;
}

function deriveProjectName(cwd: string | undefined): string {
  if (!cwd) return "default";
  const cleaned = cwd.replace(/[\\/]+$/, "");
  const home = os.homedir().replace(/[\\/]+$/, "");
  if (cleaned === home) return "~ (Home)";
  const base = path.basename(cleaned);
  return base || cleaned;
}

function loadAgentMetaMap(
  paseoHome: string,
  skills: ReturnType<typeof createSkillCollector>,
): Map<string, AgentMeta> {
  const map = new Map<string, AgentMeta>();
  const agentsRoot = path.join(paseoHome, "agents");
  if (!fs.existsSync(agentsRoot)) return map;

  let dirs: fs.Dirent[];
  try {
    dirs = fs.readdirSync(agentsRoot, { withFileTypes: true });
  } catch {
    return map;
  }

  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const subDir = path.join(agentsRoot, dir.name);
    let files: string[];
    try {
      files = fs.readdirSync(subDir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = fs.readFileSync(path.join(subDir, file), "utf8");
        const parsed = JSON.parse(raw) as AgentSessions & {
          provider?: string;
          title?: string;
          cwd?: string;
          config?: { model?: string };
        };
        if (!parsed.id) continue;
        skills.register(parsed);
        map.set(parsed.id, {
          provider: parsed.provider ?? "unknown",
          model: parsed.config?.model ?? "",
          title: parsed.title?.trim() || `Agent ${parsed.id.slice(0, 8)}`,
          project: deriveProjectName(parsed.cwd),
        });
      } catch {
        // Skip unreadable or partially written agent files
      }
    }
  }
  return map;
}

interface LocalCache {
  mtimeMs: number;
  loadedAt: number;
  data: HostRawData;
  reads: CliRead[];
}

let cachedLocal: LocalCache | null = null;
const MAX_UNTAGGED_GAP_MS = 15 * 60_000;

export function readLocalHostData(
  selfServerId: string | null,
  hostLabel: string,
  reads: CliRead[],
): HostRawData {
  const paseoHome = getPaseoHome();
  const dbPath = path.join(paseoHome, "paseo.db");

  if (!fs.existsSync(dbPath)) {
    return { serverId: selfServerId, hostLabel, prompts: [], turns: [], tools: [], skills: [] };
  }

  const stat = fs.statSync(dbPath);
  const walPath = `${dbPath}-wal`;
  const walMtime = fs.existsSync(walPath) ? fs.statSync(walPath).mtimeMs : 0;
  const effectiveMtime = Math.max(stat.mtimeMs, walMtime);

  if (
    cachedLocal &&
    cachedLocal.reads === reads &&
    cachedLocal.mtimeMs === effectiveMtime &&
    Date.now() - cachedLocal.loadedAt < 30_000 &&
    cachedLocal.data.hostLabel === hostLabel &&
    cachedLocal.data.serverId === selfServerId
  ) {
    return cachedLocal.data;
  }

  const skillCollector = createSkillCollector(extractSkillNamesFromToolDetail);
  const agents = loadAgentMetaMap(paseoHome, skillCollector);
  const scoped = new Set<string>();
  const DatabaseSync = loadDatabaseSync();
  const db = new DatabaseSync(dbPath, { readOnly: true });

  const prompts: RawPromptEvent[] = [];
  const turns: RawTurnInterval[] = [];
  const tools: RawToolEvent[] = [];

  try {
    const scopeRows = db
      .prepare("SELECT id, agent_id, subagent_id FROM timeline_scopes")
      .all() as Array<{ id: number; agent_id: string; subagent_id: string | null }>;

    const scopes = new Map<number, { agentId: string; isSubagent: boolean }>();
    for (const s of scopeRows) {
      scoped.add(s.agent_id);
      scopes.set(s.id, { agentId: s.agent_id, isSubagent: s.subagent_id !== null });
    }

    const rows = db
      .prepare(
        `SELECT scope_id, turn_id, item_type,
                json_extract(row, '$.timestamp') AS ts,
                json_extract(row, '$.provider') AS prov,
                CASE
                  WHEN item_type = 'provider_switch' THEN json_extract(row, '$.item.toModel')
                  WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.name')
                  ELSE NULL
                END AS extra,
                CASE
                  WHEN item_type = 'provider_switch' THEN json_extract(row, '$.item.fromModel')
                  ELSE NULL
                END AS from_model,
                CASE
                  WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.status')
                  ELSE NULL
                END AS tool_status,
                CASE
                  WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.mcp.server')
                  ELSE NULL
                END AS mcp_server,
                CASE
                  WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.mcp.tool')
                  ELSE NULL
                END AS mcp_tool,
                CASE
                  WHEN item_type = 'tool_call' THEN COALESCE(json_extract(row, '$.item.detail.filePath'), json_extract(row, '$.item.detail.path'))
                  ELSE NULL
                END AS tool_path,
                CASE
                  WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.detail.command')
                  ELSE NULL
                END AS tool_cmd,
                CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.callId') END AS call_id,
                CASE WHEN item_type = 'tool_call' THEN json_extract(row, '$.item.detail.exitCode') END AS exit_code,
                CASE WHEN item_type = 'tool_call' AND json_extract(row, '$.item.name') = 'skill'
                  THEN substr(json_extract(row, '$.item.detail.output'), 1, 256) END AS skill_output
         FROM timeline_rows
         WHERE retired_by IS NULL
         ORDER BY scope_id, seq_start`,
      )
      .all() as Array<{
      scope_id: number;
      turn_id: string | null;
      item_type: string;
      ts: string | null;
      prov: string | null;
      extra: string | null;
      from_model: string | null;
      tool_status: string | null;
      mcp_server: string | null;
      mcp_tool: string | null;
      tool_path: string | null;
      tool_cmd: string | null;
      call_id: string | null;
      exit_code: number | null;
      skill_output: string | null;
    }>;

    // Pre-scan first provider_switch.fromModel per scope so prompts before a model switch
    // keep their original model rather than inheriting the final configured model.
    const firstSwitchFromModel = new Map<number, string>();
    for (const r of rows) {
      if (r.item_type === "provider_switch" && !firstSwitchFromModel.has(r.scope_id)) {
        if (r.from_model) firstSwitchFromModel.set(r.scope_id, r.from_model);
      }
    }

    let currentScopeId: number | null = null;
    let curModel = "";
    let turnBounds = new Map<
      string,
      { startMs: number; endMs: number; agentLabel: string; providerFamily: string; model: string }
    >();
    let untaggedCur: {
      startMs: number;
      endMs: number;
      agentLabel: string;
      providerFamily: string;
      model: string;
    } | null = null;

    const flushScope = (scopeId: number | null) => {
      if (scopeId === null) return;
      const scopeInfo = scopes.get(scopeId);
      if (!scopeInfo) return;
      const agentKey = `${selfServerId ?? "local"}:${scopeInfo.agentId}`;
      if (untaggedCur) {
        turns.push({
          startMs: untaggedCur.startMs,
          endMs: untaggedCur.endMs,
          agentKey,
          agentLabel: untaggedCur.agentLabel,
          providerFamily: untaggedCur.providerFamily,
          model: untaggedCur.model,
        });
        untaggedCur = null;
      }
      for (const tb of turnBounds.values()) {
        turns.push({
          startMs: tb.startMs,
          endMs: tb.endMs,
          agentKey,
          agentLabel: tb.agentLabel,
          providerFamily: tb.providerFamily,
          model: tb.model,
        });
      }
      turnBounds = new Map();
    };

    for (const r of rows) {
      if (r.scope_id !== currentScopeId) {
        flushScope(currentScopeId);
        currentScopeId = r.scope_id;
        const sc = scopes.get(currentScopeId);
        const meta = sc ? agents.get(sc.agentId) : undefined;
        curModel = firstSwitchFromModel.get(currentScopeId) ?? meta?.model ?? "";
      }

      const sc = scopes.get(r.scope_id);
      if (!sc || !r.ts) continue;
      const tsMs = Date.parse(r.ts);
      if (!Number.isFinite(tsMs)) continue;

      const meta = agents.get(sc.agentId);
      const agentKey = `${selfServerId ?? "local"}:${sc.agentId}`;
      if (r.item_type === "provider_switch" && r.extra) {
        curModel = r.extra;
      }
      if (r.item_type === "tool_call") {
        if (r.mcp_server && r.mcp_tool) {
          tools.push({ tsMs, name: `${r.mcp_server}.${r.mcp_tool}`, isMcp: true });
        } else if (r.extra) {
          tools.push({ tsMs, name: r.extra });
        }
        skillCollector.timeline(
          sc.agentId, r.call_id, tsMs, r.tool_status, r.extra, r.tool_path,
          r.tool_cmd, r.exit_code, r.skill_output,
        );
      }

      const rawProv = r.prov ?? meta?.provider;
      const agentLabel = normalizeAgentLabel(rawProv);
      const providerFamily = normalizeProviderFamily(rawProv);
      const model = prettifyModelName(curModel || meta?.model, providerFamily);

      if (r.item_type === "user_message" && !sc.isSubagent) {
        prompts.push({
          tsMs,
          agentKey,
          agentId: sc.agentId,
          serverId: selfServerId,
          hostLabel,
          title: meta?.title ?? `Agent ${sc.agentId.slice(0, 8)}`,
          agentLabel,
          providerFamily,
          model,
          project: meta?.project ?? "default",
        });
      }

      if (r.turn_id) {
        const existing = turnBounds.get(r.turn_id);
        if (!existing) {
          turnBounds.set(r.turn_id, { startMs: tsMs, endMs: tsMs, agentLabel, providerFamily, model });
        } else {
          if (tsMs < existing.startMs) existing.startMs = tsMs;
          if (tsMs > existing.endMs) existing.endMs = tsMs;
        }
      } else if (r.item_type === "user_message") {
        if (untaggedCur) {
          turns.push({
            startMs: untaggedCur.startMs,
            endMs: untaggedCur.endMs,
            agentKey,
            agentLabel: untaggedCur.agentLabel,
            providerFamily: untaggedCur.providerFamily,
            model: untaggedCur.model,
          });
        }
        untaggedCur = { startMs: tsMs, endMs: tsMs, agentLabel, providerFamily, model };
      } else if (untaggedCur) {
        if (tsMs - untaggedCur.endMs <= MAX_UNTAGGED_GAP_MS) {
          untaggedCur.endMs = tsMs;
        } else {
          turns.push({
            startMs: untaggedCur.startMs,
            endMs: untaggedCur.endMs,
            agentKey,
            agentLabel: untaggedCur.agentLabel,
            providerFamily: untaggedCur.providerFamily,
            model: untaggedCur.model,
          });
          untaggedCur = null;
        }
      }
    }

    flushScope(currentScopeId);
  } finally {
    db.close();
  }

  const skills = skillCollector.finish(scoped, reads).map(([tsMs, name, id]) => ({
    tsMs, name, agentKey: (selfServerId ?? "local") + ":" + id,
  }));
  const data: HostRawData = { serverId: selfServerId, hostLabel, prompts, turns, tools, skills };
  cachedLocal = { mtimeMs: effectiveMtime, loadedAt: Date.now(), data, reads };
  return data;
}
