import type {
  AttendanceSummary,
  HomeworkStatusCode,
  HomeworkStatusName,
  HomeworkTypeCode,
  HomeworkTypeName,
  NormalizedGrade,
  NormalizedHomework,
  NormalizedLesson,
  NormalizedProfile,
  RawAttendanceStatistic,
  RawHomeworkItem,
  RawScheduleLesson,
  RawStudentVisit,
  RawUserInfo,
} from "./types.js";

const STATUS_NAME_TO_CODE: Record<HomeworkStatusName, HomeworkStatusCode> = {
  overdue: 0,
  checked: 1,
  pending: 2,
  active: 3,
  deleted: 5,
};

const STATUS_CODE_TO_NAME: Record<number, HomeworkStatusName> = {
  0: "overdue",
  1: "checked",
  2: "pending",
  3: "active",
  5: "deleted",
};

export function homeworkStatusToCode(status: HomeworkStatusName): HomeworkStatusCode {
  return STATUS_NAME_TO_CODE[status];
}

export function homeworkStatusCodeToName(code: number | undefined | null): HomeworkStatusName | "unknown" {
  if (code === undefined || code === null) return "unknown";
  return STATUS_CODE_TO_NAME[code] ?? "unknown";
}

export function homeworkTypeToCode(type: HomeworkTypeName): HomeworkTypeCode {
  return type === "lab" ? 1 : 0;
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getWeekRange(anchorDateStr?: string): { dateStart: string; dateEnd: string } {
  const base = anchorDateStr ? parseIsoDate(anchorDateStr) : new Date();
  const day = base.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diffToMonday);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  return {
    dateStart: formatIsoDate(monday),
    dateEnd: formatIsoDate(sunday),
  };
}

export function getMonthRange(year?: number, month?: number): { dateStart: string; dateEnd: string } {
  const now = new Date();
  const targetYear = year ?? now.getFullYear();
  const targetMonth = month ?? now.getMonth() + 1; // 1..12
  const firstDay = new Date(targetYear, targetMonth - 1, 1);
  const lastDay = new Date(targetYear, targetMonth, 0);
  return {
    dateStart: formatIsoDate(firstDay),
    dateEnd: formatIsoDate(lastDay),
  };
}

export function parseIsoDate(dateStr: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid date format "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new Error(`Calendar date "${dateStr}" does not exist.`);
  }
  return date;
}

export function parseSpentTime(spentTime?: string): { hours: string; minutes: string } {
  if (!spentTime || !spentTime.trim()) {
    return { hours: "00", minutes: "00" };
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(spentTime.trim());
  if (!match) {
    throw new Error(`Invalid spent_time format "${spentTime}". Expected HH:MM (e.g. "01:30").`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59) {
    throw new Error(`Invalid minutes in spent_time "${spentTime}". Minutes must be 00..59.`);
  }
  return {
    hours: String(hours).padStart(2, "0"),
    minutes: String(minutes).padStart(2, "0"),
  };
}

export function normalizeProfile(raw: RawUserInfo): NormalizedProfile {
  const groups = (raw.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    isPrimary: Boolean(g.is_primary),
    isCurrent: g.id === raw.current_group_id,
  }));

  const currentGroup = groups.find((g) => g.isCurrent) ?? groups.find((g) => g.isPrimary) ?? null;

  let diamonds = 0;
  let topCoins = 0;
  for (const gp of raw.gaming_points ?? []) {
    if (gp.new_gaming_point_types__id === 1) diamonds = Number(gp.points ?? 0);
    if (gp.new_gaming_point_types__id === 2) topCoins = Number(gp.points ?? 0);
  }

  return {
    studentId: raw.student_id ?? null,
    fullName: raw.full_name ?? "",
    streamName: raw.stream_name ?? null,
    currentGroupId: raw.current_group_id ?? currentGroup?.id ?? null,
    currentGroupName: currentGroup?.name ?? null,
    groups,
    diamonds,
    topCoins,
    achievesCount: Number(raw.achieves_count ?? 0),
  };
}

function trimSeconds(time?: string): string {
  if (!time) return "";
  return time.length >= 5 ? time.slice(0, 5) : time;
}

export function normalizeSchedule(rawList: RawScheduleLesson[]): NormalizedLesson[] {
  return [...rawList]
    .map((item) => ({
      date: item.date ?? "",
      lessonNumber: item.lesson ?? null,
      startTime: trimSeconds(item.started_at),
      endTime: trimSeconds(item.finished_at),
      subject: item.subject_name ?? "",
      teacher: item.teacher_name ?? "",
      room: item.room_name ?? "",
    }))
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.lessonNumber !== null && b.lessonNumber !== null && a.lessonNumber !== b.lessonNumber) {
        return a.lessonNumber - b.lessonNumber;
      }
      return a.startTime.localeCompare(b.startTime);
    });
}

function extractFilenameFromUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split("/").filter(Boolean).pop();
    return segment ? decodeURIComponent(segment) : null;
  } catch {
    const segment = url.split("/").filter(Boolean).pop();
    return segment ?? null;
  }
}

export function normalizeHomework(
  rawList: RawHomeworkItem[],
  fallbackStatusCode?: number
): NormalizedHomework[] {
  return rawList.map((item) => {
    const statusCode = item.status ?? fallbackStatusCode ?? null;
    const stud = item.homework_stud ?? null;
    const taskFileUrl = item.file_path ?? null;
    const taskFileName = item.filename || extractFilenameFromUrl(taskFileUrl);

    return {
      id: item.id,
      subject: item.name_spec ?? "",
      theme: item.theme ?? "",
      teacher: item.fio_teach ?? "",
      description: item.comment ?? null,
      status: homeworkStatusCodeToName(statusCode),
      statusCode,
      createdAt: item.creation_time ?? null,
      deadline: item.completion_time ?? null,
      overdueAt: item.overdue_time ?? null,
      taskFileName,
      taskFileUrl,
      submission: stud
        ? {
            submissionId: stud.id ?? null,
            mark: stud.mark ?? null,
            answerText: stud.stud_answer ?? null,
            fileName: stud.filename || extractFilenameFromUrl(stud.file_path),
            fileUrl: stud.file_path ?? null,
            submittedAt: stud.creation_time ?? null,
            teacherComment: item.homework_comment?.text_comment ?? null,
          }
        : null,
    };
  });
}

export interface HomeworkFilterOptions {
  subject?: string;
  maxMark?: number;
  emptySubmissionOnly?: boolean;
}

export function isEmptySubmission(item: NormalizedHomework): boolean {
  const sub = item.submission;
  if (!sub) return false;
  const hasAnswer = Boolean(sub.answerText?.trim());
  const hasFile = Boolean(sub.fileName?.trim() || sub.fileUrl?.trim());
  return !hasAnswer && !hasFile;
}

export function filterHomework(
  items: NormalizedHomework[],
  options: HomeworkFilterOptions
): NormalizedHomework[] {
  let result = items;

  if (options.subject?.trim()) {
    const needle = options.subject.trim().toLowerCase();
    result = result.filter((item) => item.subject.toLowerCase().includes(needle));
  }

  if (options.maxMark !== undefined) {
    result = result.filter(
      (item) =>
        item.submission !== null &&
        item.submission.mark !== null &&
        item.submission.mark <= options.maxMark!
    );
  }

  if (options.emptySubmissionOnly) {
    result = result.filter((item) => isEmptySubmission(item));
  }

  return result;
}

export function extractGrades(
  visits: RawStudentVisit[],
  options?: { subject?: string; dateFrom?: string; dateTo?: string }
): NormalizedGrade[] {
  const subjectFilter = options?.subject?.trim().toLowerCase();
  const dateFrom = options?.dateFrom?.trim();
  const dateTo = options?.dateTo?.trim();

  const grades: NormalizedGrade[] = [];
  const markFields: Array<{ key: keyof RawStudentVisit; type: NormalizedGrade["type"] }> = [
    { key: "class_work_mark", type: "class_work" },
    { key: "home_work_mark", type: "home_work" },
    { key: "lab_work_mark", type: "lab_work" },
    { key: "control_work_mark", type: "control_work" },
    { key: "final_work_mark", type: "final_work" },
  ];

  for (const visit of visits) {
    const date = visit.date_visit ?? "";
    const subject = visit.spec_name ?? "";
    if (subjectFilter && !subject.toLowerCase().includes(subjectFilter)) continue;
    if (dateFrom && date && date < dateFrom) continue;
    if (dateTo && date && date > dateTo) continue;

    for (const { key, type } of markFields) {
      const value = visit[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        grades.push({
          date,
          subject,
          teacher: visit.teacher_name ?? "",
          lessonTheme: visit.lesson_theme ?? null,
          type,
          mark: value,
        });
      }
    }
  }

  return grades.sort((a, b) => b.date.localeCompare(a.date));
}

export function summarizeGradesBySubject(grades: NormalizedGrade[]): Array<{
  subject: string;
  count: number;
  average: number;
  min: number;
  max: number;
}> {
  const grouped = new Map<string, number[]>();
  for (const g of grades) {
    const list = grouped.get(g.subject) ?? [];
    list.push(g.mark);
    grouped.set(g.subject, list);
  }

  return [...grouped.entries()]
    .map(([subject, marks]) => {
      const sum = marks.reduce((acc, v) => acc + v, 0);
      return {
        subject,
        count: marks.length,
        average: Math.round((sum / marks.length) * 100) / 100,
        min: Math.min(...marks),
        max: Math.max(...marks),
      };
    })
    .sort((a, b) => a.subject.localeCompare(b.subject));
}

export function computeAttendanceSummary(
  visits: RawStudentVisit[],
  apiStat?: RawAttendanceStatistic | null
): AttendanceSummary {
  let present = 0;
  let late = 0;
  let absent = 0;

  for (const visit of visits) {
    if (visit.status_was === 1) present += 1;
    else if (visit.status_was === 2) late += 1;
    else if (visit.status_was === 0) absent += 1;
  }

  const totalLessons = present + late + absent;
  const attendancePercent =
    totalLessons > 0 ? Math.round(((present + late) / totalLessons) * 1000) / 10 : 0;

  return {
    totalLessons,
    present,
    late,
    absent,
    attendancePercent,
    apiTotalPercent: typeof apiStat?.statTotal === "number" ? apiStat.statTotal : null,
    apiMonthPercent: typeof apiStat?.statMonth === "number" ? apiStat.statMonth : null,
  };
}
