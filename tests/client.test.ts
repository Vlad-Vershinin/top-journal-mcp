import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TopJournalApiError, TopJournalClient } from "../src/api/client.js";
import type { TopJournalConfig } from "../src/config.js";

function makeConfig(overrides: Partial<TopJournalConfig> = {}): TopJournalConfig {
  return {
    baseUrl: "https://msapi.top-academy.ru/api/v2",
    applicationKey: "test-app-key",
    username: "student",
    password: "secret",
    downloadDir: path.join(os.tmpdir(), "top-journal-mcp-test-downloads"),
    timeoutMs: 5_000,
    maxConcurrency: 3,
    maxRateLimitRetries: 3,
    rateLimitBaseDelayMs: 0,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("TopJournalClient", () => {
  it("logs in automatically and re-authenticates once on 401", async () => {
    let loginCalls = 0;
    let infoCalls = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/login")) {
        loginCalls += 1;
        return jsonResponse({ access_token: `token-${loginCalls}` });
      }
      if (url.endsWith("/settings/user-info")) {
        infoCalls += 1;
        const auth = (init?.headers as Record<string, string>)?.Authorization;
        if (auth === "Bearer token-1") {
          return jsonResponse({ message: "Expired" }, 401);
        }
        return jsonResponse({ student_id: 1, full_name: "Влад" });
      }
      return jsonResponse({ message: "Not Found" }, 404);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(makeConfig(), mockFetch);
    const info = await client.getUserInfo();

    expect(info.full_name).toBe("Влад");
    expect(loginCalls).toBe(2);
    expect(infoCalls).toBe(2);
  });

  it("submits homework as multipart FormData with file attachment", async () => {
    const tmpFile = path.join(os.tmpdir(), `hw-test-${Date.now()}.txt`);
    await fs.writeFile(tmpFile, "solution content", "utf8");

    let capturedForm: FormData | null = null;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/homework/operations/create")) {
        capturedForm = init?.body as FormData;
        return jsonResponse({ ok: true }, 201);
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    try {
      const client = new TopJournalClient(
        makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
        mockFetch
      );
      const res = await client.submitHomework({
        homeworkId: 777,
        answerText: "Сделал ДЗ",
        filePath: tmpFile,
        spentTime: "01:45",
      });

      expect(res.status).toBe(201);
      expect(capturedForm).toBeInstanceOf(FormData);
      expect(capturedForm!.get("id")).toBe("777");
      expect(capturedForm!.get("answerText")).toBe("Сделал ДЗ");
      expect(capturedForm!.get("spentTimeHour")).toBe("01");
      expect(capturedForm!.get("spentTimeMin")).toBe("45");
      const uploaded = capturedForm!.get("file") as File;
      expect(uploaded).toBeTruthy();
      expect(uploaded.name).toBe(path.basename(tmpFile));
      expect(await uploaded.text()).toBe("solution content");
    } finally {
      await fs.unlink(tmpFile).catch(() => undefined);
    }
  });

  it("throws structured TopJournalApiError when token-only auth fails", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ message: "Unauthorized" }, 401)
    ) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "expired-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    await expect(client.getUserInfo()).rejects.toBeInstanceOf(TopJournalApiError);
  });

  it("scans all homework pages with deduplication and 429 retry", async () => {
    let page2Calls = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page"));
      if (page === 1) {
        return jsonResponse([{ id: 101, name_spec: "Math" }, { id: 102, name_spec: "CS" }]);
      }
      if (page === 2) {
        page2Calls += 1;
        if (page2Calls === 1) {
          return jsonResponse({ message: "Rate limit exceeded." }, 429);
        }
        return jsonResponse([{ id: 102, name_spec: "CS" }, { id: 103, name_spec: "PM" }]);
      }
      return jsonResponse([]);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    const res = await client.getAllHomeworkPages({
      status: 1,
      type: 0,
      maxPages: 5,
      delayMs: 0,
    });

    expect(page2Calls).toBe(2);
    expect(res.scannedPages).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.items.map((x) => x.id)).toEqual([101, 102, 103]);
  });

  it("stops getAllHomeworkPages cleanly when API keeps repeating the last page (added === 0)", async () => {
    const requestedPages: number[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/count/homework")) {
        return jsonResponse([], 200);
      }
      const page = Number(url.searchParams.get("page"));
      requestedPages.push(page);
      if (page === 1) {
        return jsonResponse([{ id: 1 }, { id: 2 }]);
      }
      // API repeats page 2 forever instead of returning []
      return jsonResponse([{ id: 3 }, { id: 4 }]);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    const res = await client.getAllHomeworkPages({
      status: 0,
      type: 0,
      maxPages: 10,
      delayMs: 0,
    });

    expect(requestedPages).toEqual([1, 2, 3]);
    expect(res.scannedPages).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.items.map((x) => x.id)).toEqual([1, 2, 3, 4]);
  });

  it("stops getAllHomeworkPages immediately when byId.size reaches getHomeworkCount", async () => {
    const requestedPages: number[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/count/homework")) {
        return jsonResponse([{ counter_type: 0, counter: 4 }]);
      }
      const page = Number(url.searchParams.get("page"));
      requestedPages.push(page);
      if (page === 1) return jsonResponse([{ id: 10 }, { id: 11 }]);
      return jsonResponse([{ id: 12 }, { id: 13 }]);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    const res = await client.getAllHomeworkPages({
      status: 0,
      type: 0,
      maxPages: 10,
      delayMs: 0,
    });

    expect(requestedPages).toEqual([1, 2]);
    expect(res.scannedPages).toBe(2);
    expect(res.truncated).toBe(false);
    expect(res.items.map((x) => x.id)).toEqual([10, 11, 12, 13]);
  });

  it("retries HTTP 429 in shared requestJson honoring Retry-After", async () => {
    let calls = 0;
    const mockFetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ message: "Too Many Requests" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "0" },
        });
      }
      return jsonResponse({ student_id: 99, full_name: "Влад" });
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    const profile = await client.getUserInfo();
    expect(calls).toBe(2);
    expect(profile.student_id).toBe(99);
  });

  it("enforces maxConcurrency across simultaneous requests", async () => {
    let inFlight = 0;
    let peakInFlight = 0;

    const mockFetch = vi.fn(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return jsonResponse([]);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({
        token: "static-jwt",
        username: undefined,
        password: undefined,
        maxConcurrency: 2,
      }),
      mockFetch
    );

    await Promise.all([
      client.getFutureExams(),
      client.getFutureExams(),
      client.getFutureExams(),
      client.getFutureExams(),
      client.getFutureExams(),
    ]);

    expect(peakInFlight).toBeLessThanOrEqual(2);
  });

  it("auto-detects extension from magic bytes when downloading hash-named files", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "top-journal-dl-"));
    const pdfBytes = Buffer.from("%PDF-1.7\nhello world", "ascii");

    const mockFetch = vi.fn(async () => {
      return new Response(pdfBytes, {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    }) as unknown as typeof fetch;

    try {
      const client = new TopJournalClient(
        makeConfig({
          token: "static-jwt",
          username: undefined,
          password: undefined,
          downloadDir: tmpDir,
        }),
        mockFetch
      );

      const res = await client.downloadFile({
        fileUrl: "https://journal.top-academy.ru/files/a1b2c3d4e5f6",
      });

      expect(path.basename(res.savedPath)).toBe("a1b2c3d4e5f6.pdf");
      expect(res.detectedExtension).toBe(".pdf");
      expect(res.detectedBy).toBe("magic-bytes");
      const saved = await fs.readFile(res.savedPath);
      expect(saved.equals(pdfBytes)).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("passes spec_id to both /count/homework and /homework/operations/list", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);
      if (urlStr.includes("/count/homework")) {
        return jsonResponse([{ counter_type: 1, counter: 2 }]);
      }
      return jsonResponse([{ id: 501, id_spec: 292 }, { id: 502, id_spec: 292 }]);
    }) as unknown as typeof fetch;

    const client = new TopJournalClient(
      makeConfig({ token: "static-jwt", username: undefined, password: undefined }),
      mockFetch
    );

    const res = await client.getAllHomeworkPages({
      status: 1,
      type: 0,
      specId: 292,
      delayMs: 0,
    });

    expect(res.items.map((x) => x.id)).toEqual([501, 502]);
    expect(res.truncated).toBe(false);
    expect(requestedUrls).toEqual([
      "https://msapi.top-academy.ru/api/v2/count/homework?type=0&spec_id=292",
      "https://msapi.top-academy.ru/api/v2/homework/operations/list?page=1&status=1&type=0&spec_id=292",
    ]);
  });
});
