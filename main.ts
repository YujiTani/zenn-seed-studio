// Zenn Seed Studio — Deno desktop app
// Run (dev):    deno task dev [path/to/vault]
// Run (window): deno desktop main.ts
// Build:        deno task build   (requires Deno >= 2.9)

import { dirname, join, resolve } from "jsr:@std/path@1";
// Static text import: index.html becomes part of the module graph,
// so `deno desktop` reliably embeds it in the built .app.
import INDEX_HTML from "./index.html" with { type: "text" };

// Default vault: ~/code/my-obsidian-vault (absolute, HOME-based),
// so it works from any cwd AND inside the compiled .app (where cwd/relative
// paths and env vars aren't reliable).
const STARTED_AT = new Date().toLocaleString("ja-JP");
const HOME = Deno.env.get("HOME") ?? ".";
const DEFAULT_VAULT = join(HOME, "code", "my-obsidian-vault");
const VAULT = resolve(
  Deno.args[0] ?? Deno.env.get("VAULT_PATH") ?? DEFAULT_VAULT,
);
const SEEDS_DIR = join(VAULT, "zenn-seeds");
const DRAFTS_DIR = join(VAULT, "zenn-drafts");

// Recursive scan: returns .md files with vault-relative paths like "sub/dir/file.md".
// Hidden dirs (.obsidian etc.) are skipped.
async function listMd(root: string) {
  const out: { file: string; content: string }[] = [];
  let error: string | null = null;
  async function walk(dir: string, rel: string) {
    for await (const e of Deno.readDir(dir)) {
      if (e.name.startsWith(".")) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) await walk(join(dir, e.name), r);
      else if (e.isFile && e.name.endsWith(".md")) {
        out.push({ file: r, content: await Deno.readTextFile(join(dir, e.name)) });
      }
    }
  }
  try {
    await walk(root, "");
  } catch (err) {
    error = `${root}: ${err instanceof Error ? err.message : String(err)}`;
  }
  out.sort((a, b) => b.file.localeCompare(a.file));
  return { items: out, error };
}

// --- debug helpers ---------------------------------------------------------
async function statInfo(p: string): Promise<string> {
  try {
    const s = await Deno.stat(p);
    return s.isDirectory ? "dir" : "file";
  } catch (e) {
    return `ERROR: ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function listNames(dir: string): Promise<string[] | string> {
  try {
    const names: string[] = [];
    for await (const e of Deno.readDir(dir)) {
      names.push(e.name + (e.isDirectory ? "/" : ""));
    }
    return names.sort();
  } catch (e) {
    return `ERROR: ${e instanceof Error ? e.message : String(e)}`;
  }
}

async function debugInfo() {
  return {
    vault: VAULT,
    vaultStat: await statInfo(VAULT),
    vaultEntries: await listNames(VAULT),
    seedsDir: SEEDS_DIR,
    seedsStat: await statInfo(SEEDS_DIR),
    seedsEntries: await listNames(SEEDS_DIR),
    draftsDir: DRAFTS_DIR,
    draftsStat: await statInfo(DRAFTS_DIR),
    draftsEntries: await listNames(DRAFTS_DIR),
    home: HOME,
    cwd: (() => {
      try {
        return Deno.cwd();
      } catch {
        return "unavailable";
      }
    })(),
    args: Deno.args,
    envVaultPath: Deno.env.get("VAULT_PATH") ?? null,
    readPermission: (await Deno.permissions.query({ name: "read", path: VAULT })).state,
  };
}

// Startup diagnostics (visible in dev mode / terminal launch)
debugInfo().then((d) => console.error("[debug]", JSON.stringify(d, null, 2)));
// ---------------------------------------------------------------------------

// Reject path traversal: relative .md path, safe segments only (subdirs allowed)
function safeName(name: unknown): string | null {
  if (typeof name !== "string" || !name.endsWith(".md")) return null;
  if (name.includes("..") || name.startsWith("/") || name.includes("\\")) return null;
  const seg = /^[\w\-. ぁ-んァ-ヶ一-龠]+$/;
  if (!name.split("/").every((p) => p.length > 0 && seg.test(p))) return null;
  return name;
}

// --- claude CLI (/draft-article) -------------------------------------------
// GUI-launched .app has a minimal PATH, so search common install locations.
const EXTRA_PATH = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  `${HOME}/.local/bin`,
  `${HOME}/.claude/local`,
].join(":");

async function findClaude(): Promise<string> {
  const envBin = Deno.env.get("CLAUDE_BIN");
  if (envBin) return envBin;
  for (const c of [
    `${HOME}/.claude/local/claude`,
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    `${HOME}/.local/bin/claude`,
  ]) {
    try {
      if ((await Deno.stat(c)).isFile) return c;
    } catch { /* try next */ }
  }
  return "claude"; // hope it's on PATH
}

// macOS-only: fire-and-forget notification & sound so the user can tell
// generation is running/finished even when the app is in the background.
function notifyMac(title: string, msg: string) {
  if (Deno.build.os !== "darwin") return;
  const q = (s: string) => s.replaceAll("\\", "").replaceAll('"', "'");
  new Deno.Command("osascript", {
    args: ["-e", `display notification "${q(msg)}" with title "${q(title)}"`],
    stdout: "null",
    stderr: "null",
  }).output().catch(() => {});
}

function playSound(ok: boolean) {
  if (Deno.build.os !== "darwin") return;
  new Deno.Command("afplay", {
    args: [ok ? "/System/Library/Sounds/Glass.aiff" : "/System/Library/Sounds/Basso.aiff"],
    stdout: "null",
    stderr: "null",
  }).output().catch(() => {});
}

let draftRunning = false;

async function runDraftArticle(seedRelPath: string) {
  const seedPath = join(SEEDS_DIR, seedRelPath);
  try {
    await Deno.stat(seedPath);
  } catch {
    return { status: 404, body: { ok: false, error: `seedが見つかりません: ${seedPath}` } };
  }
  if (draftRunning) {
    return { status: 409, body: { ok: false, error: "別のドラフト生成が実行中です。完了を待ってください。" } };
  }
  draftRunning = true;
  notifyMac("Zenn Seed Studio", `ドラフト生成を開始: ${seedRelPath}`);
  try {
    const bin = await findClaude();
    const cmd = new Deno.Command(bin, {
      args: ["-p", `/draft-article ${seedPath}`],
      cwd: VAULT,
      env: { PATH: `${Deno.env.get("PATH") ?? ""}:${EXTRA_PATH}` },
      stdout: "piped",
      stderr: "piped",
    });
    const out = await cmd.output();
    const dec = new TextDecoder();
    notifyMac(
      "Zenn Seed Studio",
      out.success ? `✅ ドラフト生成が完了: ${seedRelPath}` : `❌ ドラフト生成に失敗: ${seedRelPath}`,
    );
    playSound(out.success);
    return {
      status: 200,
      body: {
        ok: out.success,
        code: out.code,
        output: dec.decode(out.stdout).slice(-4000),
        stderr: dec.decode(out.stderr).slice(-2000),
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    notifyMac("Zenn Seed Studio", "❌ claude CLI の起動に失敗しました");
    playSound(false);
    return {
      status: 500,
      body: {
        ok: false,
        error: `claude CLI の起動に失敗しました (${msg})。` +
          `CLAUDE_BIN 環境変数で claude のフルパスを指定するか、main.ts の候補パスに追記してください。`,
      },
    };
  } finally {
    draftRunning = false;
  }
}
// ---------------------------------------------------------------------------

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

// Fixed port 5555 to avoid clashing with common dev servers (3000/8000/8080)
try {
  startServer();
} catch (e) {
  if (e instanceof Deno.errors.AddrInUse) {
    console.error(
      "ポート5555が使用中です。古いプロセスが残っています:\n" +
        '  pkill -f "Zenn Seed Studio"; lsof -ti :5555 | xargs kill',
    );
    Deno.exit(1);
  }
  throw e;
}

function startServer() {
  Deno.serve({ port: 5555 }, handler);
}

async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);

  if (url.pathname === "/") {
    return new Response(INDEX_HTML, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  if (url.pathname === "/api/debug") {
    return json(await debugInfo());
  }

  if (url.pathname === "/api/data") {
    const s = await listMd(SEEDS_DIR);
    const d = await listMd(DRAFTS_DIR);
    return json({
      vault: VAULT,
      seeds: s.items,
      drafts: d.items,
      errors: [s.error, d.error].filter(Boolean),
      startedAt: STARTED_AT,
    });
  }

  if (url.pathname === "/api/save" && req.method === "POST") {
    const body = await req.json().catch(() => null);
    const file = safeName(body?.file);
    const kind = body?.kind === "seed" ? SEEDS_DIR : body?.kind === "draft" ? DRAFTS_DIR : null;
    if (!file || !kind || typeof body?.content !== "string") {
      return json({ ok: false, error: "bad request" }, 400);
    }
    const target = join(kind, file);
    await Deno.mkdir(dirname(target), { recursive: true });
    await Deno.writeTextFile(target, body.content);
    return json({ ok: true, savedAt: new Date().toISOString() });
  }

  // Delete = move into VAULT/.trash (recoverable; hidden dirs are excluded from scans)
  if (url.pathname === "/api/delete" && req.method === "POST") {
    const body = await req.json().catch(() => null);
    const file = safeName(body?.file);
    const kind = body?.kind === "seed" ? SEEDS_DIR : body?.kind === "draft" ? DRAFTS_DIR : null;
    if (!file || !kind) return json({ ok: false, error: "bad request" }, 400);
    const src = join(kind, file);
    try {
      const trashDir = join(VAULT, ".trash");
      await Deno.mkdir(trashDir, { recursive: true });
      const base = file.replaceAll("/", "__");
      let dest = join(trashDir, base);
      try {
        await Deno.stat(dest);
        dest = join(trashDir, `${Date.now()}-${base}`); // avoid overwrite
      } catch { /* dest is free */ }
      await Deno.rename(src, dest);
      return json({ ok: true, trashedTo: dest });
    } catch (e) {
      return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  if (url.pathname === "/api/draft-article" && req.method === "POST") {
    const body = await req.json().catch(() => null);
    const file = safeName(body?.file);
    if (!file) return json({ ok: false, error: "bad request" }, 400);
    const r = await runDraftArticle(file);
    return json(r.body, r.status);
  }

  return new Response("Not found", { status: 404 });
}
