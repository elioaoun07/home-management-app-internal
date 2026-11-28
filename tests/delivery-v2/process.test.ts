// The Delivery runtime runs inside the PM server. A blocking child process there
// froze the server, every health probe timed out and the Command Center showed
// Offline during a live run (2026-09-26).
import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { runProcess } from "../../scripts/delivery-v2/process.mjs";
import { createDockerCli } from "../../scripts/delivery-v2/worker-boundary.mjs";

const node = process.execPath;

describe("runProcess", () => {
  it("keeps the event loop answering while a child runs", async () => {
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 20);
    try {
      const result = await runProcess(node, ["-e", "setTimeout(() => {}, 600)"]);
      expect(result.status).toBe(0);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThanOrEqual(5);
  }, 60_000);

  it("returns spawnSync's shape: status, both streams and piped input", async () => {
    const echo = "let s = ''; process.stdin.on('data', (c) => (s += c)); process.stdin.on('end', () => { process.stdout.write(s); process.stderr.write('err'); process.exitCode = 3; })";
    const result = await runProcess(node, ["-e", echo], { input: "hello" });
    expect(result).toMatchObject({ status: 3, stdout: "hello", stderr: "err", error: null });
  }, 60_000);

  it("kills a child that outlives its timeout and reports ETIMEDOUT with no status", async () => {
    const result = await runProcess(node, ["-e", "setTimeout(() => {}, 30000)"], { timeout: 200 });
    expect(result.status).toBeNull();
    expect(result.error?.code).toBe("ETIMEDOUT");
  }, 60_000);

  it("kills a running child when its signal aborts and reports ABORT_ERR", async () => {
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 200);
    const result = await runProcess(node, ["-e", "setTimeout(() => {}, 30000)"], { signal: controller.signal });
    expect(result.status).toBeNull();
    expect(result.error?.code).toBe("ABORT_ERR");
    expect(Date.now() - started).toBeLessThan(15_000);
    const early = await runProcess(node, ["-e", "setTimeout(() => {}, 30000)"], { signal: AbortSignal.abort() });
    expect(early.error?.code).toBe("ABORT_ERR");
  }, 60_000);

  it("reports a child's close signal while the caller's AbortSignal stays attached", async () => {
    // A POSIX kill closes with a signal name; it must not be mistaken for the AbortSignal.
    const controller = new AbortController();
    const child = Object.assign(new EventEmitter(), { pid: 4242, kill: () => true, stdin: null, stdout: null, stderr: null });
    const spawnFn = (() => { setTimeout(() => child.emit("close", null, "SIGTERM"), 10); return child; }) as never;
    const result = await runProcess("fixture", [], { spawnFn, signal: controller.signal });
    expect(result).toMatchObject({ status: null, signal: "SIGTERM", error: null });
  }, 10_000);

  it("stops a child whose output overflows the buffer", async () => {
    const result = await runProcess(node, ["-e", "process.stdout.write('x'.repeat(4096))"], { maxBuffer: 1024 });
    expect(result.error?.code).toBe("ENOBUFS");
  }, 60_000);

  it("streams complete stderr lines across chunks and flushes a final unterminated line", async () => {
    const lines: string[] = [];
    const result = await runProcess(node, ["-e", "process.stderr.write('one\\r');setTimeout(()=>{process.stderr.write('\\ntwo\\nlast')},100);"], {
      onStderrLine: line => lines.push(line),
    });
    expect(result).toMatchObject({ status: 0, stderr: "one\r\ntwo\nlast", error: null });
    expect(lines).toEqual(["one", "two", "last"]);
  }, 60_000);

  it("reports a missing program as a spawn error instead of waiting forever", async () => {
    const result = await runProcess("era-no-such-program-" + process.pid, []);
    expect(result.status).toBeNull();
    expect(result.error?.code).toBe("ENOENT");
  }, 60_000);
});

describe("docker CLI", () => {
  it("preserves binary archive bytes over the existing nonblocking stdin seam", async () => {
    const docker = createDockerCli({ bin: node });
    const bytes = Buffer.from([0, 255, 128, 13, 10, 1]);
    const result = await docker.run(["-e", "const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',()=>process.stdout.write(Buffer.concat(chunks).toString('hex')));"], { input: bytes });
    expect(result).toMatchObject({ status: 0, stdout: bytes.toString("hex"), error: null });
  }, 60_000);

  it("runs without blocking and keeps a blocking variant for the setup scripts", async () => {
    const docker = createDockerCli({ bin: node });
    const pending = docker.run(["-e", "process.stdout.write('ok')"]);
    expect(pending).toBeInstanceOf(Promise);
    expect(await pending).toEqual({ status: 0, stdout: "ok", stderr: "", error: null });
    expect(docker.runSync(["-e", "process.stdout.write('ok')"])).toEqual({ status: 0, stdout: "ok", stderr: "", error: null });
  }, 60_000);
});
