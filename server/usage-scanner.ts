import type { CliRead, extractSkillNamesFromToolDetail } from "./skill-reads";

type Source = "Codex" | "Antigravity" | "Pi" | "Claude Code" | "DSH";
type Counts = [input: number, cached: number, output: number, reasoning: number];
type Request = [id: string, ts: number, model: string, ...Counts];
type Legacy = [ts: number, model: string, total: Counts, last: Counts | null];
export type TokenBucket = [ts: number, agent: Source, model: string, ...Counts];

interface FileUsage {
  mtime: number;
  size: number;
  source: Source;
  session: string;
  parent?: string;
  requests: Request[];
  legacy: Legacy[];
  reads: CliRead[];
}

interface CodexUsage {
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
}

export interface UsageScan {
  events: TokenBucket[];
  reads: CliRead[];
}

export interface UsageCacheHandle {
  loaded: boolean;
  entries: Record<string, FileUsage>;
}

// Also sent as source to "node -" over SSH. All runtime dependencies are explicit.
// Only numeric usage, models, IDs and detected skill names go into the file cache.
export async function scanUsage(
  load: NodeRequire,
  extract: typeof extractSkillNamesFromToolDetail,
  memoryCache?: UsageCacheHandle,
): Promise<UsageScan> {
  const fs = load("node:fs") as typeof import("node:fs");
  const path = load("node:path") as typeof import("node:path");
  const home = (load("node:os") as typeof import("node:os")).homedir();
  const readline = load("node:readline") as typeof import("node:readline");
  const zlib = load("node:zlib") as { createZstdDecompress?: () => import("node:stream").Transform };
  const { spawn } = load("node:child_process") as typeof import("node:child_process");
  const cachePath = path.join(home, ".cache", "paseo-wrapped-token-cache-v4.json");
  let cache: Record<string, FileUsage>;
  if (memoryCache?.loaded) {
    cache = memoryCache.entries;
  } else {
    cache = {};
    if (fs.existsSync(cachePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cache = parsed;
      } catch {
        // Corrupt cache file; rebuild cleanly.
      }
    }
    if (memoryCache) {
      memoryCache.entries = cache;
      memoryCache.loaded = true;
    }
  }
  const files = new Map<string, Source>();
  let zstdMissing = false;

  function walk(dir: string, source: Source, suffixes: string[], depth = 5) {
    if (!fs.existsSync(dir)) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && depth > 0) walk(file, source, suffixes, depth - 1);
      if (entry.isFile() && suffixes.some((suffix) => file.endsWith(suffix))) files.set(file, source);
    }
  }

  async function lines(file: string, visit: (line: string) => void) {
    // DSH appends independent frames. Node 22's decoder stops after the first one.
    const isDsh = file.endsWith(".zstd");
    const isZst = file.endsWith(".zst");
    const createZstd = zlib.createZstdDecompress;
    if (isZst && typeof createZstd !== "function") {
      throw new Error("Node runtime lacks zstd decompression");
    }
    const dsh = isDsh ? spawn("zstd", ["-qdc", "--", file], {
      stdio: ["ignore", "pipe", "pipe"],
    }) : null;
    const errChunks: Buffer[] = [];
    if (dsh) dsh.stderr.on("data", (buf: Buffer) => { if (errChunks.length < 4) errChunks.push(buf); });
    const done = dsh && new Promise<number | null>((resolve, reject) => {
      dsh.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") zstdMissing = true;
        reject(err);
      });
      dsh.once("close", resolve);
    });
    const stream = dsh ? dsh.stdout : fs.createReadStream(file);
    const input = isZst && createZstd ? stream.pipe(createZstd()) : stream;
    if (input !== stream) stream.on("error", (error: Error) => input.destroy(error));
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    try {
      const consume = async () => {
        for await (const line of rl) if (line) visit(line);
      };
      const [, code] = await Promise.all([consume(), done]);
      if (dsh && code !== 0) {
        const msg = Buffer.concat(errChunks).toString("utf8").trim().slice(0, 120);
        throw new Error("zstd exited with code " + code + (msg ? ": " + msg : ""));
      }
    } finally {
      rl.close();
      if (input !== stream) input.destroy();
      stream.destroy();
      if (dsh && dsh.exitCode === null) dsh.kill();
    }
  }

  function counts(u: CodexUsage): Counts {
    return [
      u.input_tokens ?? 0,
      u.cached_input_tokens ?? 0,
      u.output_tokens ?? 0,
      u.reasoning_output_tokens ?? 0,
    ];
  }

  async function parse(file: string, data: FileUsage) {
    let model = "";
    let perRequest = false;
    const pending = new Map<string, string[]>();
    const claude = new Map<string, Request>();
    function read(id: string, ts: number, names: string[], session = data.session) {
      for (const name of names) if (name) data.reads.push([session, id, ts, name]);
    }

    if (data.source === "Codex") {
      await lines(file, (line) => {
        if (
          !line.includes('"session_meta"') && !line.includes('"turn_context"') &&
          !line.includes('"token_usage_record"') && (perRequest || !line.includes('"token_count"')) &&
          !(line.includes('"item_completed"') && line.includes("SKILL.md"))
        ) return;
        const o = JSON.parse(line);
        const p = o.payload;
        if (!p) return;
        if (o.type === "session_meta" || o.type === "turn_context") {
          if (o.type === "session_meta" && !data.session) {
            data.session = p.id;
            data.parent = p.forked_from_id ?? p.parent_thread_id ?? p.source?.subagent?.thread_spawn?.parent_thread_id;
          }
          if (p.model) model = p.model;
          return;
        }
        const ts = Date.parse(o.timestamp);
        if (o.type === "token_usage_record" && p.usage) {
          // Older turns can precede request logging in the SAME rollout. Keep their deltas.
          // From here usage includes compactions that never advance token_count.
          perRequest = true;
          const [input, cached, output, reasoning] = counts(p.usage);
          data.requests.push([p.response_id, ts, p.model || model, Math.max(0, input - cached), cached, output, reasoning]);
        } else if (o.type === "event_msg" && p.type === "token_count" && !perRequest) {
          const info = p.info;
          if (info?.total_token_usage) {
            data.legacy.push([ts, model, counts(info.total_token_usage),
              info.last_token_usage ? counts(info.last_token_usage) : null]);
          }
        } else if (o.type === "event_msg" && p.type === "item_completed") {
          const item = p.item;
          if (item?.type !== "CommandExecution" || item.status !== "completed" || item.exit_code !== 0) return;
          const cmd = item.command;
          const shell = Array.isArray(cmd) ? (/^-[a-z]*c$/.test(cmd[1]) ? cmd[2] : cmd.join(" ")) : cmd;
          read(item.id, ts, extract(null, shell, "shell", item.aggregated_output), p.thread_id || data.session);
        }
      });
      return;
    }

    if (data.source === "Antigravity") {
      data.session = path.basename(path.dirname(path.dirname(path.dirname(file))));
      await lines(file, (line) => {
        const o = JSON.parse(line);
        const ts = Date.parse(o.created_at);
        if (o.model) model = o.model;
        if (o.input_tokens || o.output_tokens || o.cache_read_tokens) {
          data.requests.push(["", ts, o.model || model, o.input_tokens ?? 0,
            o.cache_read_tokens ?? 0, o.output_tokens ?? 0, 0]);
        }
        // The planner lists proposed tools. Only the matching successful result proves a read.
        const id = String(o.step_index);
        const names = pending.get(id);
        if (names && o.type === "GENERIC" && o.status === "DONE" && !o.error) {
          read(data.session + ":" + id, ts, names);
        }
        if (o.type !== "PLANNER_RESPONSE" || !Array.isArray(o.tool_calls)) return;
        o.tool_calls.forEach((call: {name: string; args: {Path?: string; CommandLine?: string}}, i: number) => {
          const names = extract(call.args?.Path, call.args?.CommandLine, call.name);
          if (names.length) pending.set(String(o.step_index + i + 1), names);
        });
      });
      return;
    }

    if (data.source === "DSH") {
      await lines(file, (line) => {
        const o = JSON.parse(line);
        const d = o.data;
        if (o.type === "session" && o.id) data.session = o.id;
        if (!d) return;
        if ((o.type === "request/context" || o.type === "model/selection") && typeof d.model === "string") {
          model = d.model;
        }
        if (o.type === "assistant/message" && d.usage) {
          const u = d.usage;
          data.requests.push([d.message?.id ?? "", o.time, model, (u.inputTokens ?? 0) + (u.cacheWriteTokens ?? 0),
            u.cacheReadTokens ?? 0, u.outputTokens ?? 0, 0]);
        }
        if (o.type === "tool/call" && (d.name === "skill" || line.includes("SKILL.md"))) {
          try {
            const args = typeof d.arguments === "string" ? JSON.parse(d.arguments) : d.arguments;
            if (!args || typeof args !== "object") return;
            const names = d.name === "skill"
              ? (typeof args.name === "string" && args.name ? [args.name] : [])
              : extract(args.file_path ?? args.path, args.command, d.name);
            if (names.length && d.callId) pending.set(d.callId, names);
          } catch {
            // Skip malformed tool call JSON (common on aborted/invalid model calls).
          }
        }
        if (o.type === "tool/result" && d.message && !d.message.isError) {
          const id = d.message.toolCallId;
          const names = id ? pending.get(id) : undefined;
          if (names) read(id, o.time, names);
        }
      });
      return;
    }

    await lines(file, (line) => {
      const o = JSON.parse(line);
      const m = o.message;
      const ts = Date.parse(o.timestamp);
      if (data.source === "Pi") {
        if (o.type === "session") data.session = o.id;
        if (m?.role === "assistant" && Array.isArray(m.content)) {
          for (const call of m.content) {
            if (call.type !== "toolCall") continue;
            const names = extract(call.arguments?.path, call.arguments?.command, call.name);
            if (names.length) pending.set(call.id, names);
          }
        }
        if (m?.role === "toolResult" && !m.isError) {
          const names = pending.get(m.toolCallId);
          if (names) read(m.toolCallId, ts, names);
        }
      }
      const u = m?.usage;
      if (!u) return;
      if (data.source === "Pi") {
        data.requests.push(["", ts, m.model || "", (u.input ?? 0) + (u.cacheWrite ?? 0),
          u.cacheRead ?? 0, u.output ?? 0, u.reasoning ?? 0]);
      } else {
        const id = o.requestId || m.id;
        const request: Request = [id, ts, m.model || "",
          (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0,
          u.output_tokens ?? 0, 0];
        if (request[3] + request[4] + request[5] === 0) return;
        if (id) claude.set(id, request);
        else data.requests.push(request);
      }
    });
    for (const request of claude.values()) data.requests.push(request);
  }

  const brain = path.join(home, ".gemini", "antigravity-cli", "brain");
  if (fs.existsSync(brain)) {
    try {
      for (const entry of fs.readdirSync(brain, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const logs = path.join(brain, entry.name, ".system_generated", "logs");
        const full = path.join(logs, "transcript_full.jsonl");
        const file = fs.existsSync(full) ? full : path.join(logs, "transcript.jsonl");
        if (fs.existsSync(file)) files.set(file, "Antigravity");
      }
    } catch {
      // Ignore unreadable brain directory.
    }
  }
  for (const dir of ["sessions", "archived_sessions"]) {
    walk(path.join(home, ".codex", dir), "Codex", [".jsonl", ".jsonl.zst"]);
  }
  walk(path.join(home, ".pi", "agent", "sessions"), "Pi", [".jsonl"]);
  walk(path.join(home, ".claude", "projects"), "Claude Code", [".jsonl"]);
  walk(path.join(home, ".dsh", "sessions"), "DSH", ["session.v4.jsonl.zstd"]);

  let dirty = false;
  for (const [file, source] of files) {
    if (zstdMissing && file.endsWith(".zstd")) continue;
    let st: import("node:fs").Stats;
    try {
      st = fs.statSync(file);
    } catch {
      // File moved/deleted between walk and stat (e.g., Codex archiving a rollout).
      continue;
    }
    const mtime = Math.round(st.mtimeMs);
    if (cache[file]?.mtime === mtime && cache[file].size === st.size) continue;
    const data: FileUsage = {
      mtime, size: st.size, source, session: "", requests: [], legacy: [], reads: [],
    };
    try {
      await parse(file, data);
    } catch (error) {
      // Keep any previous cached entry and retry on next scan instead of failing the whole view
      // when an active session has a partial trailing line or zstd is unavailable.
      const reason = error instanceof SyntaxError ? "invalid JSON" : String(error);
      console.error("[paseo-wrapped] skipping " + source + " file " + path.basename(file) + ": " + reason);
      continue;
    }
    cache[file] = data;
    dirty = true;
  }
  for (const key of Object.keys(cache)) {
    if (!files.has(key)) {
      delete cache[key];
      dirty = true;
    }
  }
  const buckets = new Map<string, TokenBucket>();
  const seen = new Set<string>();
  const reads: CliRead[] = [];
  function add(source: Source, ts: number, model: string, input: number, cached: number, out: number, rsn: number) {
    if (!Number.isFinite(ts + input + cached + out + rsn)) return;
    if (input < 0 || cached < 0 || out < 0 || rsn < 0) return;
    if (input + cached + out === 0) return;
    const slot = Math.floor(ts / 1_800_000) * 1_800_000;
    const key = slot + "\0" + source + "\0" + model;
    const row = buckets.get(key);
    if (row) {
      row[3] += input;
      row[4] += cached;
      row[5] += out;
      row[6] += rsn;
    } else {
      buckets.set(key, [slot, source, model, input, cached, out, rsn]);
    }
  }

  // Resolve copied snapshots across files before bucketing, including after a warm cache hit.
  const snapshots = new Set<string>();
  for (const file of Object.values(cache)) {
    for (const [, , total] of file.legacy) snapshots.add(file.session + ":" + total.join(","));
  }
  for (const file of Object.values(cache)) {
    for (const read of file.reads) reads.push(read);
    for (const [id, ts, model, input, cached, out, rsn] of file.requests) {
      if (id) {
        const key = file.source + ":" + id;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      add(file.source, ts, model, input, cached, out, rsn);
    }
    let prev: Counts | null = null;
    for (const [ts, model, total, last] of file.legacy) {
      const before: Counts | null = prev;
      prev = total;
      const signature = total.join(",");
      if (file.parent && snapshots.has(file.parent + ":" + signature)) continue;
      const [input, cached, out, rsn] = total;
      let delta: Counts = total;
      if (before && input >= before[0] && cached >= before[1] && out >= before[2] && rsn >= before[3]) {
        delta = [input - before[0], cached - before[1], out - before[2], rsn - before[3]];
      } else if (last) {
        // A fork can contain either a copied snapshot or its first NEW request on top of
        // inherited counters. A continuation in another file can also retain the same ID.
        const base = total.map((v, i) => v - last[i]);
        if (file.parent || snapshots.has(file.session + ":" + base.join(","))) delta = last;
      }
      const [inc, hit, output, reasoning] = delta;
      add("Codex", ts, model, Math.max(0, inc - hit), hit, output, reasoning);
    }
  }
  if (dirty) {
    try {
      fs.mkdirSync(path.dirname(cachePath), { mode: 0o700, recursive: true });
      const tmp = cachePath + ".tmp." + process.pid + "." + Date.now();
      fs.writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
      fs.renameSync(tmp, cachePath);
    } catch {
      // Ignore read-only filesystem errors.
    }
  }
  return { events: Array.from(buckets.values()), reads };
}
