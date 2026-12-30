import type { AgentSessions, createSkillCollector } from "./skill-reads";

interface AgentRecord extends AgentSessions {
  workspaceId?: string;
  provider?: string;
  title?: string | null;
  cwd?: string;
  config?: { model?: string };
}

interface WorkspaceRecord {
  workspaceId: string;
  title: string | null;
  displayName: string;
}

interface AgentMeta {
  provider: string;
  model: string;
  title: string;
  project: string;
}

// Shared with the SSH script via toString(). Each daemon owns its registry format.
export function loadAgentMetaMap(
  load: NodeRequire,
  db: { prepare(sql: string): { all(): Record<string, unknown>[] } },
  paseoHome: string,
  skills: ReturnType<typeof createSkillCollector>,
): Map<string, AgentMeta> {
  const fs = load("node:fs") as typeof import("node:fs");
  const path = load("node:path") as typeof import("node:path");
  const home = (load("node:os") as typeof import("node:os")).homedir().replace(/[\\/]+$/, "");
  const tables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('agents', 'workspaces')")
      .all().map((row) => row.name),
  );

  const names = new Map<string, string>();
  function addWorkspace(ws: WorkspaceRecord) {
    names.set(ws.workspaceId, ws.title ?? ws.displayName);
  }
  if (tables.has("workspaces")) {
    for (const row of db.prepare("SELECT record_json FROM workspaces").all()) {
      addWorkspace(JSON.parse(row.record_json as string));
    }
  } else {
    const file = path.join(paseoHome, "projects", "workspaces.v2.json");
    if (fs.existsSync(file)) {
      const workspaces: WorkspaceRecord[] = JSON.parse(fs.readFileSync(file, "utf8"));
      workspaces.forEach(addWorkspace);
    }
  }

  const agents = new Map<string, AgentMeta>();
  function addAgent(agent: AgentRecord) {
    const cwd = agent.cwd?.replace(/[\\/]+$/, "");
    const workspaceName = agent.workspaceId && names.get(agent.workspaceId);
    skills.register(agent);
    agents.set(agent.id, {
      provider: agent.provider ?? "unknown",
      model: agent.config?.model ?? "",
      title: workspaceName || agent.title?.trim() || `Agent ${agent.id.slice(0, 8)}`,
      project: !cwd ? "default" : cwd === home ? "~ (Home)" : path.basename(cwd) || cwd,
    });
  }
  if (tables.has("agents")) {
    for (const row of db.prepare("SELECT record_json FROM agents").all()) {
      addAgent(JSON.parse(row.record_json as string));
    }
  } else {
    const root = path.join(paseoHome, "agents");
    if (!fs.existsSync(root)) return agents;
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const sub = path.join(root, dir.name);
      for (const file of fs.readdirSync(sub)) {
        if (!file.endsWith(".json")) continue;
        const agent: AgentRecord = JSON.parse(fs.readFileSync(path.join(sub, file), "utf8"));
        if (agent.id) addAgent(agent);
      }
    }
  }
  return agents;
}
