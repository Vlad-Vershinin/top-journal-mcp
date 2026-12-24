import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TopJournalApiError, TopJournalClient } from "./api/client.js";
import {
  computeAttendanceSummary,
  extractGrades,
  filterHomework,
  formatIsoDate,
  getMonthRange,
  getWeekRange,
  homeworkStatusToCode,
  homeworkTypeToCode,
  normalizeHomework,
  normalizeProfile,
  normalizeSchedule,
  parseIsoDate,
  summarizeGradesBySubject,
} from "./formatters.js";
import type { HomeworkStatusName, NormalizedHomework } from "./types.js";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function ok(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function fail(error: unknown) {
  if (error instanceof TopJournalApiError) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              error: error.message,
              status: error.status,
              endpoint: error.endpoint,
            },
            null,
            2
          ),
        },
      ],
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}

export function createTopJournalServer(client: TopJournalClient): McpServer {
  const server = new McpServer({
    name: "top-journal-mcp",
    version: "0.1.0",
  });

  // 1. Student profile
  server.registerTool(
    "get_profile",
    {
      title: "Get Student Profile",
      description:
        "Get the authenticated student's profile: full name, stream, current group, list of all available groups, top coins, diamonds, and achievements count.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const raw = await client.getUserInfo();
        return ok(normalizeProfile(raw));
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 2. Switch active group
  server.registerTool(
    "change_current_group",
    {
      title: "Change Active Group",
      description:
        "Switch the active student group in TOP Journal (use group IDs from get_profile). Affects subsequent schedule, homework, and grade queries.",
      inputSchema: {
        group_id: z.number().int().positive().describe("Target group ID (from get_profile.groups)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ group_id }) => {
      try {
        const result = await client.changeCurrentGroup(group_id);
        return ok({ switchedToGroupId: group_id, response: result });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 3. Schedule (day / week / month / range)
  server.registerTool(
    "get_schedule",
    {
      title: "Get Class Schedule",
      description:
        "Fetch class schedule for a day, week, month, or custom date range. Defaults to today (mode='day').",
      inputSchema: {
        mode: z
          .enum(["day", "week", "month", "range"])
          .default("day")
          .describe("Query period: 'day', 'week' (Mon-Sun), 'month', or 'range'."),
        date: z
          .string()
          .regex(ISO_DATE_REGEX, "Expected YYYY-MM-DD")
          .optional()
          .describe("Anchor date in YYYY-MM-DD (used for mode='day' or mode='week'; defaults to today)."),
        date_start: z
          .string()
          .regex(ISO_DATE_REGEX, "Expected YYYY-MM-DD")
          .optional()
          .describe("Start date in YYYY-MM-DD (required for mode='range')."),
        date_end: z
          .string()
          .regex(ISO_DATE_REGEX, "Expected YYYY-MM-DD")
          .optional()
          .describe("End date in YYYY-MM-DD (required for mode='range')."),
        year: z
          .number()
          .int()
          .min(2020)
          .max(2100)
          .optional()
          .describe("Year for mode='month' (defaults to current year)."),
        month: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe("Month 1..12 for mode='month' (defaults to current month)."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ mode, date, date_start, date_end, year, month }) => {
      try {
        if (mode === "day") {
          const targetDate = date ? formatIsoDate(parseIsoDate(date)) : formatIsoDate(new Date());
          const raw = await client.getScheduleByDate(targetDate);
          const lessons = normalizeSchedule(raw);
          return ok({ mode, date: targetDate, count: lessons.length, lessons });
        }

        let range: { dateStart: string; dateEnd: string };
        if (mode === "week") {
          range = getWeekRange(date);
        } else if (mode === "month") {
          range = getMonthRange(year, month);
        } else {
          if (!date_start || !date_end) {
            throw new Error("Both date_start and date_end are required when mode='range'.");
          }
          const start = formatIsoDate(parseIsoDate(date_start));
          const end = formatIsoDate(parseIsoDate(date_end));
          if (start > end) {
            throw new Error("date_start must be earlier than or equal to date_end.");
          }
          range = { dateStart: start, dateEnd: end };
        }

        const raw = await client.getScheduleByDateRange(range.dateStart, range.dateEnd);
        const lessons = normalizeSchedule(raw);
        return ok({
          mode,
          dateStart: range.dateStart,
          dateEnd: range.dateEnd,
          count: lessons.length,
          lessons,
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 4. Homework list
  server.registerTool(
    "get_homework",
    {
      title: "Get Homework Assignments",
      description:
        "List homework or lab assignments filtered by status ('active', 'overdue', 'pending', 'checked', 'deleted', or 'all'), subject substring, max_mark, or empty_submission_only (useful for finding auto-graded mark=1 debts: status='checked', all_pages=true, max_mark=1, empty_submission_only=true). Note: older assignments may return teacher='Самостоятельная работа' — check get_grades for the real teacher name.",
      inputSchema: {
        status: z
          .enum(["active", "overdue", "pending", "checked", "deleted", "all"])
          .default("active")
          .describe(
            "Assignment status: active (to do), overdue, pending (submitted, awaiting review), checked (graded), deleted, or all."
          ),
        type: z
          .enum(["homework", "lab"])
          .default("homework")
          .describe("Assignment type: 'homework' (regular) or 'lab' (laboratory works)."),
        page: z
          .number()
          .int()
          .min(1)
          .default(1)
          .describe("Page number for paginated results (6 items/page; ignored when all_pages=true; defaults to 1)."),
        all_pages: z
          .boolean()
          .default(false)
          .describe("When true, sequentially scans all pages with automatic 429 retry and early-stop until all items are collected."),
        max_pages: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Optional upper limit of pages to scan per status when all_pages=true (defaults to 150)."),
        subject: z
          .string()
          .optional()
          .describe("Optional case-insensitive substring filter by subject name. Automatically resolves matching spec_id(s) via server-side filtering when possible for much faster scans."),
        spec_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional server-side subject ID filter (spec_id). Much faster than scanning all subjects."),
        max_mark: z
          .number()
          .int()
          .min(0)
          .max(12)
          .optional()
          .describe("Optional upper bound on graded submission mark (e.g. max_mark=1 to find failing/auto-graded 1s). Excludes ungraded items."),
        empty_submission_only: z
          .boolean()
          .optional()
          .describe("When true, keeps only items that have a submission record with neither answerText nor attached file (typical for auto-graded mark=1 debts)."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ status, type, page, all_pages, max_pages, subject, spec_id, max_mark, empty_submission_only }) => {
      try {
        const typeCode = homeworkTypeToCode(type);
        let items: NormalizedHomework[];
        let scannedPages: number | undefined;
        let truncated: boolean | undefined;

        // Resolve server-side spec_id list: explicit spec_id, or auto-resolved from subject via student-visits.
        let specIds: Array<number | undefined> = [spec_id];
        let resolvedSpecIds: number[] | undefined;
        if (spec_id === undefined && subject?.trim()) {
          try {
            const needle = subject.trim().toLowerCase();
            const visits = await client.getStudentVisits();
            const matched = new Set<number>();
            for (const v of visits) {
              if (
                typeof v.spec_id === "number" &&
                typeof v.spec_name === "string" &&
                v.spec_name.toLowerCase().includes(needle)
              ) {
                matched.add(v.spec_id);
              }
            }
            if (matched.size > 0 && matched.size <= 10) {
              resolvedSpecIds = [...matched];
              specIds = resolvedSpecIds;
            }
          } catch {
            // Fall back to unfiltered scan + client-side subject filter.
          }
        }

        const buckets: HomeworkStatusName[] =
          status === "all" ? ["active", "overdue", "pending", "checked"] : [status];
        const merged = new Map<number, NormalizedHomework>();

        if (all_pages) {
          scannedPages = 0;
          truncated = false;
          for (const sid of specIds) {
            for (const bucket of buckets) {
              const code = homeworkStatusToCode(bucket);
              const result = await client.getAllHomeworkPages({
                status: code,
                type: typeCode,
                specId: sid,
                maxPages: max_pages,
              });
              scannedPages += result.scannedPages;
              if (result.truncated) truncated = true;
              for (const hw of normalizeHomework(result.items, code)) {
                merged.set(hw.id, hw);
              }
            }
          }
        } else {
          const tasks = specIds.flatMap((sid) =>
            buckets.map(async (bucket) => {
              const code = homeworkStatusToCode(bucket);
              const raw = await client.getHomeworkList({
                status: code,
                type: typeCode,
                page,
                specId: sid,
              });
              return normalizeHomework(raw, code);
            })
          );
          const settled = await Promise.allSettled(tasks);
          for (const res of settled) {
            if (res.status === "fulfilled") {
              for (const hw of res.value) {
                merged.set(hw.id, hw);
              }
            }
          }
        }
        items = [...merged.values()];

        const hasClientFilter = Boolean(
          (subject?.trim() && !resolvedSpecIds) ||
            max_mark !== undefined ||
            empty_submission_only
        );
        items = filterHomework(items, {
          subject,
          maxMark: max_mark,
          emptySubmissionOnly: empty_submission_only,
        });

        return ok({
          status,
          type,
          page: all_pages ? null : page,
          allPages: all_pages,
          ...(spec_id !== undefined ? { specId: spec_id } : {}),
          ...(resolvedSpecIds ? { resolvedSpecIds } : {}),
          ...(scannedPages !== undefined ? { scannedPages, truncated } : {}),
          ...(hasClientFilter && !all_pages
            ? {
                note: `Filtered on page ${page} only (API returns ~6 items/page). Pass all_pages=true to scan full history.`,
              }
            : {}),
          count: items.length,
          items,
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 5. Homework counts
  server.registerTool(
    "get_homework_counts",
    {
      title: "Get Homework Counters",
      description:
        "Get counts of homework or lab assignments grouped by status (active, overdue, pending, checked), optionally filtered by spec_id.",
      inputSchema: {
        type: z
          .enum(["homework", "lab"])
          .default("homework")
          .describe("Assignment type: 'homework' or 'lab'."),
        spec_id: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional server-side subject ID filter (spec_id)."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ type, spec_id }) => {
      try {
        const raw = await client.getHomeworkCount(homeworkTypeToCode(type), spec_id);
        const byStatus: Record<string, number> = {};
        const names: Record<number, string> = {
          0: "overdue",
          1: "checked",
          2: "pending",
          3: "active",
          4: "total",
          5: "deleted",
        };
        for (const row of raw) {
          const key = names[row.counter_type] ?? `type_${row.counter_type}`;
          byStatus[key] = row.counter;
        }
        return ok({ type, counters: byStatus, raw });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 6. Download homework attachment
  server.registerTool(
    "download_homework_file",
    {
      title: "Download Homework File",
      description:
        "Download a homework task file or submitted file from its URL (from get_homework.taskFileUrl or submission.fileUrl) to the local disk. Automatically detects the file extension from Content-Disposition or magic bytes (PDF, DOCX, PPTX, XLSX, ZIP, PNG, JPEG, etc.) when the URL has a hash filename without an extension.",
      inputSchema: {
        file_url: z.string().url().describe("Direct file URL returned by get_homework."),
        destination_path: z
          .string()
          .optional()
          .describe(
            "Optional local destination file path. Defaults to TOP_JOURNAL_DOWNLOAD_DIR/<filename>."
          ),
        file_name_hint: z
          .string()
          .optional()
          .describe("Optional filename to use when destination_path is omitted."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ file_url, destination_path, file_name_hint }) => {
      try {
        const result = await client.downloadFile({
          fileUrl: file_url,
          destinationPath: destination_path,
          fileNameHint: file_name_hint,
        });
        return ok(result);
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 7. Submit homework (write operation)
  server.registerTool(
    "submit_homework",
    {
      title: "Submit Homework Solution",
      description:
        "Submit a homework solution with a text answer and/or a local file attachment. At least one of answer_text or file_path must be provided. Notes: (1) Can overwrite an existing auto-graded mark=1 empty submission and reset mark to null; (2) POST /homework/operations/create does not echo spent_time back in the response.",
      inputSchema: {
        homework_id: z
          .number()
          .int()
          .positive()
          .describe("Homework assignment ID (from get_homework.items[].id)."),
        answer_text: z
          .string()
          .optional()
          .describe("Text comment or answer to submit with the homework."),
        file_path: z
          .string()
          .optional()
          .describe("Absolute or relative local path to a file to upload as the homework attachment."),
        spent_time: z
          .string()
          .regex(/^\d{1,2}:\d{2}$/, "Expected HH:MM")
          .optional()
          .describe("Optional time spent on the assignment in HH:MM format (e.g. '01:30'). Defaults to '00:00'."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ homework_id, answer_text, file_path, spent_time }) => {
      try {
        if (!answer_text?.trim() && !file_path?.trim()) {
          throw new Error("Provide at least one of answer_text or file_path.");
        }
        const res = await client.submitHomework({
          homeworkId: homework_id,
          answerText: answer_text,
          filePath: file_path,
          spentTime: spent_time,
        });
        return ok({
          submitted: res.status === 200 || res.status === 201,
          status: res.status,
          homeworkId: homework_id,
          response: res.data,
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 8. Delete homework submission (destructive write operation)
  server.registerTool(
    "delete_homework_submission",
    {
      title: "Delete Homework Submission",
      description:
        "Delete an already submitted (unchecked) homework solution so it can be resubmitted. Requires submission_id (from get_homework.items[].submission.submissionId).",
      inputSchema: {
        submission_id: z
          .number()
          .int()
          .positive()
          .describe("Submitted homework ID (homework_stud.id, NOT the assignment id)."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ submission_id }) => {
      try {
        const res = await client.deleteHomeworkSubmission(submission_id);
        return ok({ submissionId: submission_id, ...res });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 9. Grades
  server.registerTool(
    "get_grades",
    {
      title: "Get Grades & Subject Averages",
      description:
        "Fetch student grades (class work, homework, lab, control, final) with optional filters by subject and date range, plus per-subject averages.",
      inputSchema: {
        subject: z
          .string()
          .optional()
          .describe("Optional case-insensitive substring filter by subject name."),
        date_from: z
          .string()
          .regex(ISO_DATE_REGEX, "Expected YYYY-MM-DD")
          .optional()
          .describe("Filter grades from this date (inclusive, YYYY-MM-DD)."),
        date_to: z
          .string()
          .regex(ISO_DATE_REGEX, "Expected YYYY-MM-DD")
          .optional()
          .describe("Filter grades up to this date (inclusive, YYYY-MM-DD)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .default(100)
          .describe("Maximum number of individual grade entries to return (averages are always computed across all matched grades)."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ subject, date_from, date_to, limit }) => {
      try {
        const visits = await client.getStudentVisits();
        const allGrades = extractGrades(visits, {
          subject,
          dateFrom: date_from,
          dateTo: date_to,
        });
        const bySubject = summarizeGradesBySubject(allGrades);
        const overallAverage =
          allGrades.length > 0
            ? Math.round(
                (allGrades.reduce((acc, g) => acc + g.mark, 0) / allGrades.length) * 100
              ) / 100
            : null;

        return ok({
          totalGrades: allGrades.length,
          overallAverage,
          bySubject,
          grades: allGrades.slice(0, limit),
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 10. Attendance
  server.registerTool(
    "get_attendance",
    {
      title: "Get Attendance Statistics",
      description:
        "Get attendance summary (present, late, absent counts and percentages) plus a list of recent absences/lates.",
      inputSchema: {
        recent_misses_limit: z
          .number()
          .int()
          .min(0)
          .max(100)
          .default(20)
          .describe("How many recent absent/late lessons to include (defaults to 20)."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ recent_misses_limit }) => {
      try {
        const [visits, apiStat] = await Promise.all([
          client.getStudentVisits(),
          client.getAttendanceStatistic().catch(() => null),
        ]);
        const summary = computeAttendanceSummary(visits, apiStat);
        const recentMisses = visits
          .filter((v) => v.status_was === 0 || v.status_was === 2)
          .sort((a, b) => (b.date_visit ?? "").localeCompare(a.date_visit ?? ""))
          .slice(0, recent_misses_limit)
          .map((v) => ({
            date: v.date_visit ?? "",
            subject: v.spec_name ?? "",
            teacher: v.teacher_name ?? "",
            status: v.status_was === 2 ? "late" : "absent",
            lessonTheme: v.lesson_theme ?? null,
          }));

        return ok({ summary, recentMisses });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 11. Progress & attendance charts
  server.registerTool(
    "get_progress_charts",
    {
      title: "Get Progress & Attendance Charts",
      description:
        "Fetch time-series chart data for average grade progress and attendance from the TOP Journal dashboard.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const [averageProgress, attendance] = await Promise.all([
          client.getAverageProgressChart(),
          client.getAttendanceChart(),
        ]);
        return ok({ averageProgress, attendance });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 12. Upcoming exams
  server.registerTool(
    "get_exams",
    {
      title: "Get Upcoming Exams",
      description: "List upcoming exams from the student's dashboard.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const exams = await client.getFutureExams();
        return ok({ count: exams.length, exams });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 13. Leaderboard (group / stream)
  server.registerTool(
    "get_leaderboard",
    {
      title: "Get Group & Stream Leaderboard",
      description:
        "Fetch student ranking in the group or stream along with the authenticated student's position.",
      inputSchema: {
        scope: z
          .enum(["group", "stream", "both"])
          .default("group")
          .describe("Leaderboard scope: 'group', 'stream', or 'both'."),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ scope }) => {
      try {
        const [points, group, stream] = await Promise.all([
          client.getLeaderPoints(),
          scope === "group" || scope === "both" ? client.getLeaderboardGroup() : Promise.resolve(null),
          scope === "stream" || scope === "both" ? client.getLeaderboardStream() : Promise.resolve(null),
        ]);

        return ok({
          scope,
          points,
          ...(group !== null ? { group } : {}),
          ...(stream !== null ? { stream } : {}),
        });
      } catch (error) {
        return fail(error);
      }
    }
  );

  // 14. Teacher reviews
  server.registerTool(
    "get_reviews",
    {
      title: "Get Teacher Reviews",
      description: "Fetch teacher reviews and feedback left about the student.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const reviews = await client.getReviews();
        return ok({ count: reviews.length, reviews });
      } catch (error) {
        return fail(error);
      }
    }
  );

  return server;
}
