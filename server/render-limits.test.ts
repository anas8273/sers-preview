import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const processMock = vi.hoisted(() => ({ spawn: vi.fn() }));
const fsMock = vi.hoisted(() => ({ existsSync: vi.fn() }));
vi.mock("node:child_process", () => processMock);
vi.mock("node:fs", () => fsMock);
import { hasPopplerBinary, pdfPageCount, runPoppler } from "./render-limits";
let child: any;
const originalPlatform = process.platform;
function setPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, "platform", {
    value: platform,
    configurable: true,
  });
}
beforeEach(() => {
  child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  processMock.spawn.mockReset().mockReturnValue(child);
  fsMock.existsSync.mockReset().mockReturnValue(true);
  setPlatform(originalPlatform);
});
afterEach(() => {
  setPlatform(originalPlatform);
  vi.useRealTimers();
});

describe("bounded native PDF conversion", () => {
  it("uses /usr/bin/prlimit on POSIX when present and waits for actual child close on cancellation", async () => {
    setPlatform("linux");
    fsMock.existsSync.mockImplementation(p => p === "/usr/bin/prlimit");
    const controller = new AbortController();
    const result = runPoppler(
      "pdfinfo",
      ["/private/output.pdf"],
      controller.signal
    );
    let settled = false;
    const assertion = expect(
      result.finally(() => {
        settled = true;
      })
    ).rejects.toMatchObject({ statusCode: 504 });
    controller.abort();
    await Promise.resolve();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(settled).toBe(false);
    child.emit("close", null, "SIGKILL");
    await assertion;
    expect(processMock.spawn.mock.calls[0][0]).toBe("/usr/bin/prlimit");
    expect(processMock.spawn.mock.calls[0][1]).toEqual(
      expect.arrayContaining([
        "--as=536870912",
        "--cpu=20",
        "--nofile=64",
        "--fsize=8388608",
        "pdfinfo",
      ])
    );
  });

  it("falls back to direct bounded spawn with windowsHide on Windows or when prlimit is absent", async () => {
    setPlatform("win32");
    fsMock.existsSync.mockReturnValue(false);
    const controller = new AbortController();
    const result = runPoppler("pdfinfo", ["C:\\tmp\\out.pdf"], controller.signal);
    child.stdout.emit("data", Buffer.from("Pages: 2\n"));
    child.emit("close", 0);
    await expect(result).resolves.toBe("Pages: 2\n");
    expect(processMock.spawn).toHaveBeenCalledWith(
      "pdfinfo",
      ["C:\\tmp\\out.pdf"],
      expect.objectContaining({ windowsHide: true })
    );

    const missing = runPoppler("pdftoppm", ["-png"], new AbortController().signal);
    child.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    child.emit("close", null);
    await expect(missing).rejects.toThrow("Document parser is unavailable");

    fsMock.existsSync.mockImplementation(p => String(p).endsWith("pdfinfo.exe"));
    expect(
      hasPopplerBinary("pdfinfo", { PATH: "C:\\tools\\poppler\\bin" }, "win32")
    ).toBe(true);
    fsMock.existsSync.mockReturnValue(false);
    expect(
      hasPopplerBinary("pdfinfo", { PATH: "C:\\tools\\poppler\\bin" }, "win32")
    ).toBe(false);
  });

  it("kills a parser that exceeds its own deadline or output budget", async () => {
    vi.useFakeTimers();
    const first = runPoppler(
      "pdfinfo",
      ["x.pdf"],
      new AbortController().signal
    );
    const timedOut = expect(first).rejects.toMatchObject({ statusCode: 504 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    child.emit("close", null);
    await timedOut;
    const second = runPoppler(
      "pdfinfo",
      ["y.pdf"],
      new AbortController().signal
    );
    const tooLarge = expect(second).rejects.toThrow("output limit");
    child.stdout.emit("data", Buffer.alloc(65_537));
    child.emit("close", null);
    await tooLarge;
  });

  it("rejects missing or excessive page counts instead of returning truncated content", () => {
    expect(pdfPageCount("Pages: 16\nEncrypted: no\n", 80)).toBe(16);
    expect(() => pdfPageCount("Pages: 81\n", 80)).toThrow("page limit");
    expect(() => pdfPageCount("Pages: 21\n", 20)).toThrow("page limit");
    expect(() => pdfPageCount("Pages: unknown\n", 80)).toThrow("page count");
  });
});
