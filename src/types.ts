export type HomeworkStatusCode = 0 | 1 | 2 | 3 | 5;

export type HomeworkStatusName = "overdue" | "checked" | "pending" | "active" | "deleted";

export type HomeworkTypeCode = 0 | 1;

export type HomeworkTypeName = "homework" | "lab";

export interface RawGroup {
  id: number;
  name: string;
  group_status?: number;
  is_primary?: boolean;
}

export interface RawGamingPoint {
  new_gaming_point_types__id?: number;
  points?: number;
}

export interface RawUserInfo {
  student_id?: number;
  current_group_id?: number;
  full_name?: string;
  stream_name?: string;
  achieves_count?: number;
  level?: number;
  groups?: RawGroup[];
  gaming_points?: RawGamingPoint[];
  [key: string]: unknown;
}

export interface RawScheduleLesson {
  date?: string;
  lesson?: number;
  started_at?: string;
  finished_at?: string;
  teacher_name?: string;
  subject_name?: string;
  room_name?: string;
  [key: string]: unknown;
}

export interface RawHomeworkSubmission {
  id?: number;
  mark?: number | null;
  stud_answer?: string | null;
  filename?: string | null;
  file_path?: string | null;
  creation_time?: string | null;
  auto_mark?: boolean;
  [key: string]: unknown;
}

export interface RawHomeworkItem {
  id: number;
  id_spec?: number;
  id_teach?: number;
  name_spec?: string;
  theme?: string;
  fio_teach?: string;
  comment?: string | null;
  creation_time?: string | null;
  completion_time?: string | null;
  overdue_time?: string | null;
  filename?: string | null;
  file_path?: string | null;
  status?: number;
  homework_stud?: RawHomeworkSubmission | null;
  homework_comment?: { text_comment?: string | null; [key: string]: unknown } | null;
  [key: string]: unknown;
}

export interface RawHomeworkCounter {
  counter_type: number;
  counter: number;
}

export interface RawStudentVisit {
  date_visit?: string;
  lesson_number?: number;
  lesson_theme?: string | null;
  spec_id?: number;
  spec_name?: string;
  teacher_name?: string;
  status_was?: number; // 1 = present, 2 = late, 0 = absent
  class_work_mark?: number | null;
  home_work_mark?: number | null;
  lab_work_mark?: number | null;
  control_work_mark?: number | null;
  final_work_mark?: number | null;
  [key: string]: unknown;
}

export interface RawAttendanceStatistic {
  statTotal?: number | null;
  statMonth?: number | null;
  [key: string]: unknown;
}

export interface RawFutureExam {
  spec?: string;
  date?: string;
  [key: string]: unknown;
}

export interface RawLeaderboardEntry {
  id?: number;
  full_name?: string;
  position?: number;
  amount?: number;
  photo_path?: string | null;
  [key: string]: unknown;
}

export interface RawLeaderPoints {
  totalCount?: number;
  studentPosition?: number;
  [key: string]: unknown;
}

export interface NormalizedProfile {
  studentId: number | null;
  fullName: string;
  streamName: string | null;
  currentGroupId: number | null;
  currentGroupName: string | null;
  groups: Array<{ id: number; name: string; isPrimary: boolean; isCurrent: boolean }>;
  diamonds: number;
  topCoins: number;
  achievesCount: number;
}

export interface NormalizedLesson {
  date: string;
  lessonNumber: number | null;
  startTime: string;
  endTime: string;
  subject: string;
  teacher: string;
  room: string;
}

export interface NormalizedHomework {
  id: number;
  subject: string;
  theme: string;
  teacher: string;
  description: string | null;
  status: HomeworkStatusName | "unknown";
  statusCode: number | null;
  createdAt: string | null;
  deadline: string | null;
  overdueAt: string | null;
  taskFileName: string | null;
  taskFileUrl: string | null;
  submission: {
    submissionId: number | null;
    mark: number | null;
    answerText: string | null;
    fileName: string | null;
    fileUrl: string | null;
    submittedAt: string | null;
    teacherComment: string | null;
  } | null;
}

export interface NormalizedGrade {
  date: string;
  subject: string;
  teacher: string;
  lessonTheme: string | null;
  type: "class_work" | "home_work" | "lab_work" | "control_work" | "final_work";
  mark: number;
}

export interface AttendanceSummary {
  totalLessons: number;
  present: number;
  late: number;
  absent: number;
  attendancePercent: number;
  apiTotalPercent: number | null;
  apiMonthPercent: number | null;
}
