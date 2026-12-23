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
      maxRetries: 2,
    });

    expect(page2Calls).toBe(2);
    expect(res.scannedPages).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.items.map((x) => x.id)).toEqual([101, 102, 103]);
  });
});
