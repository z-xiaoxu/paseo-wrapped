export type CliRead = [sessionId: string, callId: string, tsMs: number, name: string];
export type SkillRow = [tsMs: number, name: string, agentId: string];

interface Session {
  sessionId?: string;
}

export interface AgentSessions {
  id: string;
  persistence?: Session;
  previousSessions?: Session[];
}

// These functions are also embedded in the SSH script. Keep them free of module state.
export function extractSkillNamesFromToolDetail(
  filePath: string | null | undefined,
  command: string | null | undefined,
  toolName: string | null | undefined,
  output?: string | null,
): string[] {
  const tool = (toolName ?? "").trim().toLowerCase().split(/[ ·]/, 1)[0];
  if (tool === "skill") {
    const name = output?.match(/^\s*<skill_content name="([^"]+)">/)?.[1];
    return name ? [name] : [];
  }

  const found = new Set<string>();
  function readPath(value: string) {
    const cleaned = value.replace(/^"|"$/g, "");
    const brace = cleaned.match(/(?:^|[/\\])skills[/\\](?:[^/\\]+[/\\])*\{([a-zA-Z0-9_.,-]+)\}[/\\]SKILL\.md$/)?.[1];
    if (brace) {
      for (const item of brace.split(",")) if (item) found.add(item);
      return;
    }
    const name = cleaned.match(/(?:^|[/\\])skills[/\\](?:[^/\\]+[/\\])*([a-zA-Z0-9_.-]+)[/\\]SKILL\.md$/)?.[1];
    if (name) found.add(name);
  }
  if (filePath && /^(read|read_file|view_file)$/.test(tool)) readPath(filePath);
  if (!command?.includes("SKILL.md") || !/^(shell|bash|run_command|exec_command|terminal)$/.test(tool)) {
    return Array.from(found);
  }

  // Inspect arguments of read commands, never arbitrary prompt text, file writes or existence checks.
  function inspect(args: string[]) {
    let start = 0;
    while (/^(?:\w+=|(?:then|do|if|command)$)/.test(args[start] ?? "")) start++;
    const bin = args[start]?.split("/").pop();
    if (!bin) return;
    const rest = args.slice(start + 1);
    if (bin === "ssh" || (/^(bash|sh|zsh)$/.test(bin) && rest.some((v) => /^-[a-z]*c$/.test(v)))) {
      const nested = rest.find((arg) => arg.includes("SKILL.md"));
      if (nested) parse(nested);
      return;
    }
    if (bin === "bytedcli" && rest.slice(0, 3).join(" ") === "codebase repo file") {
      if (rest[3]) readPath(rest[3]);
      return;
    }
    if (!/^(cat|bat|head|tail|less|more|nl|sed|awk|rg|grep)$/.test(bin)) return;
    if (bin === "sed" && rest.some((v) => /^-i|^--in-place/.test(v))) return;
    let pattern = /^(sed|awk|rg|grep)$/.test(bin);
    for (const arg of rest) {
      if (arg.startsWith("-")) continue;
      if (pattern) {
        pattern = false;
        continue;
      }
      readPath(arg);
    }
  }

  function parse(script: string) {
    // Paseo may wrap a displayed command in an extra pair of shell quotes.
    const text = script.trim()
      .replace(/^['"](?=[a-zA-Z/])/, "")
      .replace(/\\\n/g, " ")
      .replace(/<<-?\s*['"]?(\w+)['"]?[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, "\n");
    const parts = text.match(/(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\;&|<>])+|&&|\|\||[;\n&|<>]/g) ?? [];
    let args: string[] = [];
    for (const part of parts) {
      if (/^[;\n&|<>]/.test(part)) {
        inspect(args);
        args = [];
      } else {
        args.push(part.replace(/['"]/g, ""));
      }
    }
    inspect(args);
  }
  parse(command);
  // A loop may try several candidate paths, only some of which exist. Require the
  // returned front matter for indirect reads instead of counting the whole list.
  if (output && /\b(?:cat|head|sed|rg|grep)\s+[^;\n]*\$|git show /.test(command)) {
    const headers = new Set(Array.from(output.matchAll(/^name:\s*["']?([\w.-]+)["']?\s*$/gm), (m) => m[1]));
    for (const m of command.matchAll(/[/\\]skills[/\\](?:[^/\\]+[/\\])*([\w.-]+)[/\\]SKILL\.md/g)) {
      if (headers.has(m[1])) found.add(m[1]);
    }
  }
  return Array.from(found);
}

// Paseo may escape or shorten displayed shell commands. Match the native invocation
// by ID first. Without a shared call ID, only recover sessions missing from the timeline.
export function createSkillCollector(extract: typeof extractSkillNamesFromToolDetail) {
  const owners = new Map<string, string>();
  const completed = new Map<string, { agent: string; ts: number }>();
  const seen = new Set<string>();
  const rows: SkillRow[] = [];
  let anonSeq = 0;

  function add(agentId: string, callId: string | null | undefined, ts: number, name: string) {
    if (!name) return;
    const key = callId ? callId + "\0" + name : "anon:" + ++anonSeq + "\0" + name;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push([ts, name, agentId]);
  }

  return {
    register(agent: AgentSessions) {
      for (const session of [agent.persistence, ...(agent.previousSessions ?? [])]) {
        let id = session?.sessionId;
        if (id?.startsWith("plugin:")) {
          try {
            const { data } = JSON.parse(id.slice(7));
            id = data?.sessionId ?? data?.dshSessionId;
          } catch {
            id = undefined;
          }
        }
        if (id) owners.set(id, agent.id);
      }
    },
    timeline(
      agent: string, callId: string | null | undefined, ts: number, status: string | null,
      name: string | null, path: string | null, command: string | null,
      exitCode: number | null, output: string | null,
    ) {
      if (status !== "completed" || (exitCode != null && exitCode !== 0)) return;
      if (callId && command?.includes("SKILL.md")) completed.set(callId, { agent, ts });
      for (const skill of extract(path, command, name, output)) add(agent, callId, ts, skill);
    },
    finish(scoped: Set<string>, reads: CliRead[]) {
      for (const [session, id, ts, name] of reads) {
        const match = completed.get(id);
        if (match) {
          add(match.agent, id, match.ts, name);
          continue;
        }
        const owner = owners.get(session);
        if (owner && !scoped.has(owner)) add(owner, id, ts, name);
      }
      return rows;
    },
  };
}
