import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_USER_AGENT, type TopJournalConfig } from "../config.js";
import { detectFileInfo, type DetectionSource } from "../file-utils.js";
import { parseSpentTime } from "../formatters.js";
import type {
  HomeworkStatusCode,
  HomeworkTypeCode,
  RawAttendanceStatistic,
  RawFutureExam,
  RawHomeworkCounter,
  RawHomeworkItem,
  RawLeaderboardEntry,
  RawLeaderPoints,
  RawScheduleLesson,
  RawStudentVisit,
  RawUserInfo,
} from "../types.js";

const MAX_RETRY_AFTER_MS = 60_000;

export class TopJournalApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly details?: unknown;

  constructor(message: string, status: number, endpoint: string, details?: unknown) {
    super(message);
    this.name = "TopJournalApiError";
    this.status = status;
    this.endpoint = endpoint;
    this.details = details;
  }
}

export interface SubmitHomeworkParams {
  homeworkId: number;
  answerText?: string;
  filePath?: string;
  spentTime?: string;
}

export interface DownloadFileResult {
  savedPath: string;
  sizeBytes: number;
  contentType: string | null;
  detectedExtension: string | null;
  detectedBy: DetectionSource;
}

export class TopJournalClient {
  private readonly config: TopJournalConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly maxConcurrency: number;
  private readonly maxRateLimitRetries: number;
  private readonly rateLimitBaseDelayMs: number;
  private accessToken: string | null;
  private loginPromise: Promise<string> | null = null;
  private activeRequests = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(config: TopJournalConfig, fetchImpl: typeof fetch = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    this.accessToken = config.token ?? null;
    this.maxConcurrency = Math.max(1, config.maxConcurrency ?? 3);
    this.maxRateLimitRetries = Math.max(0, config.maxRateLimitRetries ?? 4);
    this.rateLimitBaseDelayMs = Math.max(0, config.rateLimitBaseDelayMs ?? 1_500);
  }

  private getBaseHeaders(): Record<string, string> {
    return {
      Accept: "application/json, text/plain, */*",
      Origin: "https://journal.top-academy.ru",
      Referer: "https://journal.top-academy.ru/",
      "User-Agent": DEFAULT_USER_AGENT,
    };
  }

  private canLoginWithCredentials(): boolean {
    return Boolean(this.config.username && this.config.password);
  }

  private async runWithConcurrencyLimit<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeRequests >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }
    this.activeRequests += 1;
    try {
      return await fn();
    } finally {
      this.activeRequests -= 1;
      const next = this.waitQueue.shift();
      if (next) next();
    }
  }

  private async ensureToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.accessToken) {
      return this.accessToken;
    }

    if (!this.canLoginWithCredentials()) {
      if (forceRefresh) {
        throw new TopJournalApiError(
          "JWT token expired or rejected (401/403). Update TOP_JOURNAL_TOKEN or configure TOP_JOURNAL_USERNAME and TOP_JOURNAL_PASSWORD for automatic re-login.",
          401,
          "/auth/login"
        );
      }
      throw new TopJournalApiError(
        "Missing authentication credentials. Set TOP_JOURNAL_USERNAME and TOP_JOURNAL_PASSWORD (or TOP_JOURNAL_TOKEN) in environment variables.",
        401,
        "/auth/login"
      );
    }

    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => {
        this.loginPromise = null;
      });
    }

    return this.loginPromise;
  }

  async login(): Promise<string> {
    if (!this.config.username || !this.config.password) {
      throw new TopJournalApiError(
        "TOP_JOURNAL_USERNAME and TOP_JOURNAL_PASSWORD are required to log in.",
        401,
        "/auth/login"
      );
    }

    const endpoint = "/auth/login";
    const response = await this.fetchWithTimeout(`${this.config.baseUrl}${endpoint}`, {
      method: "POST",
      headers: {
        ...this.getBaseHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        application_key: this.config.applicationKey,
        id_city: null,
        username: this.config.username,
        password: this.config.password,
      }),
    });

    const parsed = await this.parseBody(response);
    if (!response.ok) {
      const serverMessage = extractErrorMessage(parsed);
      throw new TopJournalApiError(
        serverMessage || `Login failed with HTTP ${response.status}`,
        response.status,
        endpoint,
        parsed
      );
    }

    const token =
      typeof parsed === "object" && parsed !== null && "access_token" in parsed
        ? String((parsed as { access_token?: unknown }).access_token ?? "")
        : "";

    if (!token) {
      throw new TopJournalApiError(
        "Login response did not include access_token.",
        502,
        endpoint,
        parsed
      );
    }

    this.accessToken = token;
    return token;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new TopJournalApiError(
          `Request timed out after ${this.config.timeoutMs}ms`,
          408,
          url
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async parseBody(response: Response): Promise<unknown> {
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  private computeRateLimitDelayMs(response: Response, attempt: number): number {
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
      const seconds = Number(retryAfter.trim());
      if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS);
      }
      const dateMs = Date.parse(retryAfter);
      if (Number.isFinite(dateMs)) {
        const diff = dateMs - Date.now();
        if (diff > 0) {
          return Math.min(diff, MAX_RETRY_AFTER_MS);
        }
      }
    }
    return Math.min(this.rateLimitBaseDelayMs * attempt, MAX_RETRY_AFTER_MS);
  }

  private async executeAuthedFetch(
    url: string,
    init: {
      method?: "GET" | "POST" | "DELETE";
      jsonBody?: unknown;
      formDataFactory?: () => Promise<FormData>;
    } = {},
    allowAuthRetry = true,
    rateLimitAttempt = 0
  ): Promise<Response> {
    const response = await this.runWithConcurrencyLimit(async () => {
      const token = await this.ensureToken(false);
      const headers: Record<string, string> = {
        ...this.getBaseHeaders(),
        Authorization: `Bearer ${token}`,
      };

      let body: BodyInit | undefined;
      if (init.formDataFactory) {
        body = await init.formDataFactory();
        // Do not set Content-Type manually so fetch sets multipart/form-data with boundary.
      } else if (init.jsonBody !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(init.jsonBody);
      }

      return this.fetchWithTimeout(url, {
        method: init.method ?? "GET",
        headers,
        body,
      });
    });

    if (response.status === 429 && rateLimitAttempt < this.maxRateLimitRetries) {
      const delayMs = this.computeRateLimitDelayMs(response, rateLimitAttempt + 1);
      if (delayMs > 0) {
        await sleep(delayMs);
      }
      return this.executeAuthedFetch(url, init, allowAuthRetry, rateLimitAttempt + 1);
    }

    if ((response.status === 401 || response.status === 403) && allowAuthRetry && this.canLoginWithCredentials()) {
      await this.ensureToken(true);
      return this.executeAuthedFetch(url, init, false, rateLimitAttempt);
    }

    return response;
  }

  private async requestJson<T>(
    endpoint: string,
    init: {
      method?: "GET" | "POST" | "DELETE";
      jsonBody?: unknown;
      formDataFactory?: () => Promise<FormData>;
    } = {}
  ): Promise<{ status: number; data: T }> {
    const response = await this.executeAuthedFetch(`${this.config.baseUrl}${endpoint}`, init);
    const parsed = await this.parseBody(response);
    if (!response.ok) {
      const serverMessage = extractErrorMessage(parsed);
      throw new TopJournalApiError(
        serverMessage || `API request failed with HTTP ${response.status} on ${endpoint}`,
        response.status,
        endpoint,
        parsed
      );
    }

    return { status: response.status, data: parsed as T };
  }

  async getUserInfo(): Promise<RawUserInfo> {
    const { data } = await this.requestJson<RawUserInfo>("/settings/user-info");
    return data ?? {};
  }

  async changeCurrentGroup(groupId: number): Promise<unknown> {
    const { data } = await this.requestJson<unknown>("/settings/change-current-group", {
      method: "POST",
      jsonBody: { id_tgroups: groupId },
    });
    return data;
  }

  async getScheduleByDate(date: string): Promise<RawScheduleLesson[]> {
    const { data } = await this.requestJson<RawScheduleLesson[]>(
      `/schedule/operations/get-by-date?date_filter=${encodeURIComponent(date)}`
    );
    return Array.isArray(data) ? data : [];
  }

  async getScheduleByDateRange(dateStart: string, dateEnd: string): Promise<RawScheduleLesson[]> {
    const { data } = await this.requestJson<RawScheduleLesson[]>(
      `/schedule/operations/get-by-date-range?date_start=${encodeURIComponent(dateStart)}&date_end=${encodeURIComponent(dateEnd)}`
    );
    return Array.isArray(data) ? data : [];
  }

  async getHomeworkList(params: {
    status: HomeworkStatusCode;
    type: HomeworkTypeCode;
    page?: number;
    specId?: number;
  }): Promise<RawHomeworkItem[]> {
    const page = params.page ?? 1;
    const specQuery = params.specId !== undefined ? `&spec_id=${params.specId}` : "";
    const { data } = await this.requestJson<RawHomeworkItem[]>(
      `/homework/operations/list?page=${page}&status=${params.status}&type=${params.type}${specQuery}`
    );
    return Array.isArray(data) ? data : [];
  }

  async getAllHomeworkPages(params: {
    status: HomeworkStatusCode;
    type: HomeworkTypeCode;
    specId?: number;
    maxPages?: number;
    delayMs?: number;
  }): Promise<{ items: RawHomeworkItem[]; scannedPages: number; truncated: boolean }> {
    const maxPages = params.maxPages ?? 150;
    const delayMs = params.delayMs ?? 300;
    const byId = new Map<number, RawHomeworkItem>();
    let scannedPages = 0;
    let truncated = true;

    let expectedTotal: number | null = null;
    try {
      const counters = await this.getHomeworkCount(params.type, params.specId);
      const match = counters.find((c) => c.counter_type === params.status);
      if (match && typeof match.counter === "number" && match.counter >= 0) {
        expectedTotal = match.counter;
      }
    } catch {
      // Counter lookup is a best-effort optimization; fall back to added === 0 stop condition.
    }

    if (expectedTotal === 0) {
      return { items: [], scannedPages: 0, truncated: false };
    }

    for (let page = 1; page <= maxPages; page++) {
      const pageItems = await this.getHomeworkList({
        status: params.status,
        type: params.type,
        page,
        specId: params.specId,
      });

      scannedPages = page;
      if (!pageItems || pageItems.length === 0) {
        truncated = false;
        break;
      }

      let added = 0;
      for (const item of pageItems) {
        if (typeof item.id === "number") {
          if (!byId.has(item.id)) {
            added += 1;
          }
          byId.set(item.id, item);
        }
      }

      if (added === 0) {
        truncated = false;
        break;
      }

      if (expectedTotal !== null && byId.size >= expectedTotal) {
        truncated = false;
        break;
      }

      if (delayMs > 0 && page < maxPages) {
        await sleep(delayMs);
      }
    }

    return { items: [...byId.values()], scannedPages, truncated };
  }

  async getHomeworkCount(type: HomeworkTypeCode = 0, specId?: number): Promise<RawHomeworkCounter[]> {
    const specQuery = specId !== undefined ? `&spec_id=${specId}` : "";
    const { data } = await this.requestJson<RawHomeworkCounter[]>(
      `/count/homework?type=${type}${specQuery}`
    );
    return Array.isArray(data) ? data : [];
  }

  async submitHomework(params: SubmitHomeworkParams): Promise<{ status: number; data: unknown }> {
    const { hours, minutes } = parseSpentTime(params.spentTime);

    let fileBuffer: Buffer | null = null;
    let fileName: string | null = null;
    if (params.filePath) {
      const resolvedPath = path.resolve(params.filePath);
      const stat = await fs.stat(resolvedPath);
      if (!stat.isFile()) {
        throw new Error(`Path "${resolvedPath}" is not a regular file.`);
      }
      fileBuffer = await fs.readFile(resolvedPath);
      fileName = path.basename(resolvedPath);
    }

    return this.requestJson<unknown>("/homework/operations/create", {
      method: "POST",
      formDataFactory: async () => {
        const form = new FormData();
        form.append("id", String(params.homeworkId));
        form.append("answerText", params.answerText ?? "");
        form.append("spentTimeHour", hours);
        form.append("spentTimeMin", minutes);
        if (fileBuffer && fileName) {
          const blob = new Blob([new Uint8Array(fileBuffer)], {
            type: "application/octet-stream",
          });
          form.append("file", blob, fileName);
        }
        return form;
      },
    });
  }

  async deleteHomeworkSubmission(submissionId: number): Promise<{ status: number; deleted: boolean }> {
    const { status } = await this.requestJson<unknown>("/homework/operations/delete", {
      method: "POST",
      formDataFactory: async () => {
        const form = new FormData();
        form.append("id", String(submissionId));
        return form;
      },
    });
    return { status, deleted: status === 200 || status === 204 };
  }

  async downloadFile(params: {
    fileUrl: string;
    destinationPath?: string;
    fileNameHint?: string;
  }): Promise<DownloadFileResult> {
    const parsedUrl = new URL(params.fileUrl);
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      throw new Error(`Unsupported URL protocol: ${parsedUrl.protocol}`);
    }

    const response = await this.executeAuthedFetch(params.fileUrl, { method: "GET" });

    if (!response.ok) {
      throw new TopJournalApiError(
        `Failed to download file (HTTP ${response.status})`,
        response.status,
        params.fileUrl
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const contentType = response.headers.get("content-type");
    const contentDisposition = response.headers.get("content-disposition");
    const detected = detectFileInfo(buffer, contentDisposition, contentType);

    let targetPath: string;
    if (params.destinationPath) {
      targetPath = path.resolve(params.destinationPath);
    } else {
      const urlName = decodeURIComponent(
        parsedUrl.pathname.split("/").filter(Boolean).pop() || "homework-file"
      );
      const rawName = params.fileNameHint?.trim() || detected.fileNameFromHeader || urlName;
      let safeName = rawName.replace(/[<>:"/\\|?*]/g, "_");
      if (!path.extname(safeName) && detected.extension) {
        safeName += detected.extension;
      }
      targetPath = path.join(this.config.downloadDir, safeName);
    }

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);

    return {
      savedPath: targetPath,
      sizeBytes: buffer.byteLength,
      contentType,
      detectedExtension: detected.extension,
      detectedBy: detected.detectedBy,
    };
  }

  async getStudentVisits(): Promise<RawStudentVisit[]> {
    const { data } = await this.requestJson<RawStudentVisit[]>(
      "/progress/operations/student-visits"
    );
    return Array.isArray(data) ? data : [];
  }

  async getAttendanceStatistic(): Promise<RawAttendanceStatistic | null> {
    const { data } = await this.requestJson<RawAttendanceStatistic>(
      "/dashboard/progress/attendance-statistic"
    );
    return data ?? null;
  }

  async getAverageProgressChart(): Promise<unknown> {
    const { data } = await this.requestJson<unknown>("/dashboard/chart/average-progress");
    return data;
  }

  async getAttendanceChart(): Promise<unknown> {
    const { data } = await this.requestJson<unknown>("/dashboard/chart/attendance");
    return data;
  }

  async getFutureExams(): Promise<RawFutureExam[]> {
    const { data } = await this.requestJson<RawFutureExam[]>("/dashboard/info/future-exams");
    return Array.isArray(data) ? data : [];
  }

  async getLeaderboardGroup(): Promise<RawLeaderboardEntry[]> {
    const { data } = await this.requestJson<RawLeaderboardEntry[]>(
      "/dashboard/progress/leader-group"
    );
    return Array.isArray(data) ? data : [];
  }

  async getLeaderboardStream(): Promise<RawLeaderboardEntry[]> {
    const { data } = await this.requestJson<RawLeaderboardEntry[]>(
      "/dashboard/progress/leader-stream"
    );
    return Array.isArray(data) ? data : [];
  }

  async getLeaderPoints(): Promise<{ group: RawLeaderPoints | null; stream: RawLeaderPoints | null }> {
    const [groupRes, streamRes] = await Promise.allSettled([
      this.requestJson<RawLeaderPoints>("/dashboard/progress/leader-group-points"),
      this.requestJson<RawLeaderPoints>("/dashboard/progress/leader-stream-points"),
    ]);
    return {
      group: groupRes.status === "fulfilled" ? groupRes.value.data : null,
      stream: streamRes.status === "fulfilled" ? streamRes.value.data : null,
    };
  }

  async getReviews(): Promise<unknown[]> {
    const { data } = await this.requestJson<unknown[]>("/reviews/index/list");
    return Array.isArray(data) ? data : [];
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorMessage(body: unknown): string | null {
  if (!body) return null;
  if (typeof body === "string") return body.slice(0, 300);
  if (typeof body === "object") {
    const obj = body as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
    if (Array.isArray(body) && body.length > 0) {
      const first = body[0] as Record<string, unknown>;
      if (typeof first?.message === "string") return first.message;
    }
  }
  return null;
}
