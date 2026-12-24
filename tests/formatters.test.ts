import { describe, expect, it } from "vitest";
import { detectFileInfo } from "../src/file-utils.js";
import {
  computeAttendanceSummary,
  extractGrades,
  filterHomework,
  getMonthRange,
  getWeekRange,
  normalizeHomework,
  normalizeProfile,
  normalizeSchedule,
  parseIsoDate,
  parseSpentTime,
  summarizeGradesBySubject,
} from "../src/formatters.js";

describe("formatters", () => {
  it("normalizes student profile with groups and gaming points", () => {
    const profile = normalizeProfile({
      student_id: 42,
      current_group_id: 7,
      full_name: "Иван Петров",
      stream_name: "РПО 2026",
      achieves_count: 5,
      groups: [
        { id: 7, name: "П-23-1", is_primary: true },
        { id: 8, name: "Англ-1", is_primary: false },
      ],
      gaming_points: [
        { new_gaming_point_types__id: 1, points: 30 },
        { new_gaming_point_types__id: 2, points: 900 },
      ],
    });

    expect(profile.studentId).toBe(42);
    expect(profile.currentGroupName).toBe("П-23-1");
    expect(profile.diamonds).toBe(30);
    expect(profile.topCoins).toBe(900);
    expect(profile.groups).toHaveLength(2);
    expect(profile.groups[0].isCurrent).toBe(true);
  });

  it("sorts schedule lessons by date and lesson number", () => {
    const lessons = normalizeSchedule([
      {
        date: "2026-12-21",
        lesson: 2,
        started_at: "11:05:00",
        finished_at: "12:25:00",
        subject_name: "SQL",
        teacher_name: "Петрова",
        room_name: "211",
      },
      {
        date: "2026-12-21",
        lesson: 1,
        started_at: "09:30:00",
        finished_at: "10:50:00",
        subject_name: "C#",
        teacher_name: "Иванов",
        room_name: "Онлайн",
      },
    ]);

    expect(lessons.map((l) => l.subject)).toEqual(["C#", "SQL"]);
    expect(lessons[0].startTime).toBe("09:30");
    expect(lessons[0].endTime).toBe("10:50");
  });

  it("normalizes homework items with submission and extracted filename", () => {
    const items = normalizeHomework([
      {
        id: 100,
        name_spec: "ASP.NET",
        theme: "Middleware",
        fio_teach: "Смирнов А.А.",
        comment: "Сделать кастомный middleware",
        completion_time: "2026-12-25 23:59:00",
        filename: null,
        file_path: "https://journal.top-academy.ru/files/task_01.pdf",
        status: 1,
        homework_stud: { id: 55, mark: 12, stud_answer: "Готово" },
        homework_comment: { text_comment: "Отлично!" },
      },
    ]);

    expect(items[0].status).toBe("checked");
    expect(items[0].taskFileName).toBe("task_01.pdf");
    expect(items[0].submission?.submissionId).toBe(55);
    expect(items[0].submission?.mark).toBe(12);
    expect(items[0].submission?.teacherComment).toBe("Отлично!");
  });

  it("extracts grades, filters by subject/date, and summarizes averages", () => {
    const visits = [
      {
        date_visit: "2026-12-19",
        spec_name: "C#",
        teacher_name: "Иванов",
        status_was: 1,
        class_work_mark: 12,
        home_work_mark: 10,
      },
      {
        date_visit: "2026-12-18",
        spec_name: "SQL",
        teacher_name: "Петрова",
        status_was: 2,
        home_work_mark: 8,
      },
      {
        date_visit: "2026-12-17",
        spec_name: "SQL",
        teacher_name: "Петрова",
        status_was: 0,
      },
    ];

    const grades = extractGrades(visits);
    expect(grades).toHaveLength(3);

    const csOnly = extractGrades(visits, { subject: "c#" });
    expect(csOnly).toHaveLength(2);

    const bySubject = summarizeGradesBySubject(grades);
    expect(bySubject).toEqual([
      { subject: "C#", count: 2, average: 11, min: 10, max: 12 },
      { subject: "SQL", count: 1, average: 8, min: 8, max: 8 },
    ]);

    const attendance = computeAttendanceSummary(visits, { statTotal: 90, statMonth: 85 });
    expect(attendance).toEqual({
      totalLessons: 3,
      present: 1,
      late: 1,
      absent: 1,
      attendancePercent: 66.7,
      apiTotalPercent: 90,
      apiMonthPercent: 85,
    });
  });

  it("calculates week and month ranges and validates dates and spent_time", () => {
    expect(getWeekRange("2026-12-22")).toEqual({
      dateStart: "2026-12-21",
      dateEnd: "2026-12-27",
    });
    expect(getMonthRange(2026, 2)).toEqual({
      dateStart: "2026-02-01",
      dateEnd: "2026-02-28",
    });
    expect(() => parseIsoDate("2026-02-30")).toThrow();
    expect(parseSpentTime("1:30")).toEqual({ hours: "01", minutes: "30" });
    expect(parseSpentTime(undefined)).toEqual({ hours: "00", minutes: "00" });
    expect(() => parseSpentTime("01:75")).toThrow();
  });

  it("filters homework by maxMark and emptySubmissionOnly for closing debts", () => {
    const items = normalizeHomework([
      {
        id: 23400,
        name_spec: "ПМ.01",
        theme: "Авто-единица",
        status: 1,
        homework_stud: { id: 1, mark: 1, stud_answer: null, filename: null, file_path: null },
      },
      {
        id: 23401,
        name_spec: "ПМ.01",
        theme: "Реальная сдача на 1",
        status: 1,
        homework_stud: { id: 2, mark: 1, stud_answer: "Вот решение" },
      },
      {
        id: 23402,
        name_spec: "ПМ.01",
        theme: "Хорошая оценка",
        status: 1,
        homework_stud: { id: 3, mark: 11, stud_answer: "Готово" },
      },
      {
        id: 23403,
        name_spec: "ПМ.01",
        theme: "Ещё не сдано",
        status: 3,
        homework_stud: null,
      },
    ]);

    const autoOnes = filterHomework(items, { maxMark: 1, emptySubmissionOnly: true });
    expect(autoOnes.map((x) => x.id)).toEqual([23400]);

    const allLowMarks = filterHomework(items, { maxMark: 1 });
    expect(allLowMarks.map((x) => x.id)).toEqual([23400, 23401]);
  });

  it("detects file extensions from Content-Disposition and magic bytes", () => {
    const pdf = Buffer.from("%PDF-1.4\n...", "ascii");
    expect(detectFileInfo(pdf, null, "application/octet-stream")).toEqual({
      fileNameFromHeader: null,
      extension: ".pdf",
      detectedBy: "magic-bytes",
    });

    const pptx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("ppt/presentation.xml", "ascii"),
    ]);
    expect(detectFileInfo(pptx, null, null).extension).toBe(".pptx");

    const docx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("word/document.xml", "ascii"),
    ]);
    expect(detectFileInfo(docx, null, null).extension).toBe(".docx");

    const xlsx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("xl/workbook.xml", "ascii"),
    ]);
    expect(detectFileInfo(xlsx, null, null).extension).toBe(".xlsx");

    const plainZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("src/index.ts", "ascii"),
    ]);
    expect(detectFileInfo(plainZip, null, null).extension).toBe(".zip");

    const cd = detectFileInfo(
      Buffer.from("hello"),
      "attachment; filename*=UTF-8''%D0%9B%D0%B0%D0%B1%D0%B0_1.docx",
      "application/octet-stream"
    );
    expect(cd).toEqual({
      fileNameFromHeader: "Лаба_1.docx",
      extension: ".docx",
      detectedBy: "content-disposition",
    });
  });
});
