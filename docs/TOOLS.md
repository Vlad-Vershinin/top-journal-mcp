# Справочник MCP-инструментов (`top-journal-mcp`)

Все инструменты возвращают JSON в `content[0].text`. При ошибке возвращается `isError: true` и JSON вида:

```json
{
  "error": "Описание ошибки",
  "status": 401,
  "endpoint": "/settings/user-info"
}
```

---

## 1. Профиль и группы

### `get_profile`
Возвращает профиль авторизованного студента: ФИО, поток, текущую группу, список всех доступных групп, топкоины, кристаллы и число достижений.

- **Тип:** `read-only`
- **Параметры:** нет
- **Ответ:**
  ```json
  {
    "studentId": 42,
    "fullName": "Иванов Иван Иванович",
    "streamName": "РПО 2026",
    "currentGroupId": 7,
    "currentGroupName": "П-23-1",
    "groups": [
      { "id": 7, "name": "П-23-1", "isPrimary": true, "isCurrent": true },
      { "id": 8, "name": "Англ-1", "isPrimary": false, "isCurrent": false }
    ],
    "diamonds": 30,
    "topCoins": 900,
    "achievesCount": 5
  }
  ```

---

### `change_current_group`
Переключает активную группу студента в журнале. Влияет на последующие запросы расписания, ДЗ и оценок.

- **Тип:** `write` (идемпотентный)
- **Параметры:**
  | Параметр | Тип | Обязательный | Описание |
  | --- | --- | --- | --- |
  | `group_id` | `integer (> 0)` | да | ID целевой группы из `get_profile.groups[].id` |
- **Пример вызова:**
  ```json
  { "group_id": 8 }
  ```
- **Ответ:**
  ```json
  { "switchedToGroupId": 8, "response": ... }
  ```

---

## 2. Расписание

### `get_schedule`
Возвращает расписание занятий, отсортированное по дате и номеру пары.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `mode` | `"day" \| "week" \| "month" \| "range"` | `"day"` | Период выборки |
  | `date` | `string (YYYY-MM-DD)` | сегодня | Опорная дата для `mode="day"` или `mode="week"` (пн–вс) |
  | `date_start` | `string (YYYY-MM-DD)` | — | Начало периода (обязателен для `mode="range"`) |
  | `date_end` | `string (YYYY-MM-DD)` | — | Конец периода (обязателен для `mode="range"`) |
  | `year` | `integer (2020..2100)` | текущий год | Год для `mode="month"` |
  | `month` | `integer (1..12)` | текущий месяц | Месяц для `mode="month"` |
- **Примеры вызова:**
  ```json
  { "mode": "day" }
  { "mode": "week", "date": "2026-12-22" }
  { "mode": "month", "year": 2026, "month": 12 }
  { "mode": "range", "date_start": "2026-12-21", "date_end": "2026-12-26" }
  ```
- **Ответ:**
  ```json
  {
    "mode": "day",
    "date": "2026-12-22",
    "count": 2,
    "lessons": [
      {
        "date": "2026-12-22",
        "lessonNumber": 1,
        "startTime": "09:30",
        "endTime": "10:50",
        "subject": "ASP.NET",
        "teacher": "Иванов И.И.",
        "room": "211"
      }
    ]
  }
  ```

---

## 3. Домашние задания и лабораторные

### `get_homework`
Возвращает список ДЗ или лабораторных работ с описанием, дедлайнами, ссылкой на файл-условие и данными о сдаче/оценке.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `status` | `"active" \| "overdue" \| "pending" \| "checked" \| "deleted" \| "all"` | `"active"` | Статус: `active` (к выполнению), `overdue` (просроченные), `pending` (на проверке), `checked` (проверенные), `deleted` (удалённые), `all` (собирает `active` + `overdue` + `pending` + `checked`) |
  | `type` | `"homework" \| "lab"` | `"homework"` | Обычные ДЗ (`0`) или лабораторные (`1`) |
  | `page` | `integer (>= 1)` | `1` | Номер страницы пагинации (~6 элементов/стр.; игнорируется при `all_pages=true`) |
  | `all_pages` | `boolean` | `false` | Сканировать все страницы с авто-остановкой и 429-ретраем (нужно для поиска по всей истории) |
  | `max_pages` | `integer (1..200)` | `150` | Верхний предел страниц на статус при `all_pages=true` |
  | `subject` | `string` | — | Регистронезависимый фильтр по подстроке названия предмета (автоматически резолвит `spec_id` для быстрой серверной фильтрации) |
  | `spec_id` | `integer (> 0)` | — | Явный серверный фильтр по ID предмета (`spec_id`), в десятки раз быстрее полного скана |
  | `max_mark` | `integer (0..12)` | — | Оставить только оценённые работы с `submission.mark <= max_mark` (например `max_mark: 1` для поиска «единиц») |
  | `empty_submission_only` | `boolean` | — | Оставить только работы с пустой сдачей (нет ни `answerText`, ни файла — типично для авто-единиц) |
- **Примеры вызова:**
  ```json
  { "status": "active", "type": "homework", "subject": "C#" }
  { "status": "checked", "all_pages": true, "max_mark": 1, "empty_submission_only": true }
  ```
- **Ответ:**
  ```json
  {
    "status": "active",
    "type": "homework",
    "page": 1,
    "count": 1,
    "items": [
      {
        "id": 100,
        "subject": "C#",
        "theme": "Middleware в ASP.NET Core",
        "teacher": "Смирнов А.А.",
        "description": "Реализовать логирующий middleware",
        "status": "active",
        "statusCode": 3,
        "createdAt": "2026-12-20 10:00:00",
        "deadline": "2026-12-25 23:59:00",
        "overdueAt": null,
        "taskFileName": "task_01.pdf",
        "taskFileUrl": "https://journal.top-academy.ru/files/task_01.pdf",
        "submission": {
          "submissionId": 55,
          "mark": 12,
          "answerText": "Готово",
          "fileName": "solution.zip",
          "fileUrl": "https://...",
          "submittedAt": "2026-12-22 18:00:00",
          "teacherComment": "Отлично!"
        }
      }
    ]
  }
  ```
  > `submission` равен `null`, если работа ещё не сдана. Для `submit_homework` нужен `items[].id`, а для `delete_homework_submission` — `items[].submission.submissionId`.
  > В старых записях ДЗ сервер может возвращать `teacher: "Самостоятельная работа"` — реальное ФИО преподавателя по предмету можно посмотреть через `get_grades`.

---

### `get_homework_counts`
Быстрая сводка по количеству ДЗ или лабораторных в каждом статусе.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `type` | `"homework" \| "lab"` | `"homework"` | Тип заданий |
  | `spec_id` | `integer (> 0)` | — | Опциональный серверный фильтр по ID предмета |
- **Ответ:**
  ```json
  {
    "type": "homework",
    "counters": {
      "overdue": 1,
      "checked": 14,
      "pending": 2,
      "active": 3
    },
    "raw": [...]
  }
  ```

---

### `download_homework_file`
Скачивает файл-условие ДЗ (или файл сданного решения) по URL из `get_homework` на локальный диск. Если URL содержит хэш-имя без расширения, расширение автоматически определяется по заголовку `Content-Disposition`, magic bytes (`%PDF-`, OOXML `ppt/` → `.pptx`, `word/` → `.docx`, `xl/` → `.xlsx`, `.zip`, `.png`, `.jpg`, `.gif`, `.webp`, `.rar`, `.7z`) или `Content-Type`.

- **Тип:** `write` (создаёт/перезаписывает файл на диске)
- **Параметры:**
  | Параметр | Тип | Обязательный | Описание |
  | --- | --- | --- | --- |
  | `file_url` | `string (URL)` | да | Ссылка `taskFileUrl` или `submission.fileUrl` из `get_homework` |
  | `destination_path` | `string` | нет | Локальный путь сохранения. По умолчанию `TOP_JOURNAL_DOWNLOAD_DIR/<имя_файла>` (с автодобавлением расширения, если его нет) |
  | `file_name_hint` | `string` | нет | Имя файла, если `destination_path` не указан |
- **Пример вызова:**
  ```json
  {
    "file_url": "https://journal.top-academy.ru/files/task_01.pdf",
    "file_name_hint": "aspnet_task_01.pdf"
  }
  ```
- **Ответ:**
  ```json
  {
    "savedPath": "F:\\code\\mcp\\top-journal-mcp\\downloads\\aspnet_task_01.pdf",
    "sizeBytes": 124800,
    "contentType": "application/pdf",
    "detectedExtension": ".pdf",
    "detectedBy": "magic-bytes"
  }
  ```

---

### `submit_homework`
Отправляет решение ДЗ (текст и/или файл с диска) через `POST /homework/operations/create` (`multipart/form-data`).

- **Тип:** `write`
- **Параметры:**
  | Параметр | Тип | Обязательный | Описание |
  | --- | --- | --- | --- |
  | `homework_id` | `integer (> 0)` | да | ID задания (`get_homework.items[].id`) |
  | `answer_text` | `string` | одно из двух* | Текстовый ответ / комментарий / ссылка на GitHub |
  | `file_path` | `string` | одно из двух* | Путь к локальному файлу для загрузки |
  | `spent_time` | `string (HH:MM)` | нет | Затраченное время (например `"01:30"`). По умолчанию `"00:00"` |
  > \* Нужно передать хотя бы `answer_text` или `file_path`.
- **Пример вызова:**
  ```json
  {
    "homework_id": 100,
    "answer_text": "Ссылка на репозиторий: https://github.com/...",
    "file_path": "F:/code/cs/hw10/archive.zip",
    "spent_time": "01:45"
  }
  ```
- **Ответ:**
  ```json
  {
    "submitted": true,
    "status": 201,
    "homeworkId": 100,
    "response": ...
  }
  ```
  > **Особенности API:**
  > - `submit_homework` может перезаписать уже существующую пустую авто-оценённую сдачу (`mark: 1`, `answerText: null`) — при этом `mark` сбрасывается в `null`, и работа переходит на проверку преподавателю.
  > - Эндпоинт `POST /homework/operations/create` не возвращает переданное `spent_time` обратно в теле ответа.

---

### `delete_homework_submission`
Удаляет уже отправленное (ещё не проверенное) решение, чтобы можно было пересдать работу.

- **Тип:** `destructive`
- **Параметры:**
  | Параметр | Тип | Обязательный | Описание |
  | --- | --- | --- | --- |
  | `submission_id` | `integer (> 0)` | да | ID сданного решения (`get_homework.items[].submission.submissionId`, **не** `items[].id`!) |
- **Пример вызова:**
  ```json
  { "submission_id": 55 }
  ```
- **Ответ:**
  ```json
  { "submissionId": 55, "status": 204, "deleted": true }
  ```

---

## 4. Оценки, посещаемость, экзамены и рейтинг

### `get_grades`
Возвращает оценки по занятиям (`class_work`, `home_work`, `lab_work`, `control_work`, `final_work`), сводку по каждому предмету (средний балл, минимум, максимум, количество) и общий средний балл.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `subject` | `string` | — | Фильтр по подстроке названия предмета |
  | `date_from` | `string (YYYY-MM-DD)` | — | Нижняя граница даты (включительно) |
  | `date_to` | `string (YYYY-MM-DD)` | — | Верхняя граница даты (включительно) |
  | `limit` | `integer (1..500)` | `100` | Сколько отдельных оценок вернуть в `grades` (средние всегда считаются по всем найденным) |
- **Пример вызова:**
  ```json
  { "subject": "SQL", "date_from": "2026-09-01" }
  ```
- **Ответ:**
  ```json
  {
    "totalGrades": 12,
    "overallAverage": 11.25,
    "bySubject": [
      { "subject": "SQL", "count": 12, "average": 11.25, "min": 9, "max": 12 }
    ],
    "grades": [
      {
        "date": "2026-12-18",
        "subject": "SQL",
        "teacher": "Петрова",
        "lessonTheme": "Индексы и планы запросов",
        "type": "home_work",
        "mark": 12
      }
    ]
  }
  ```

---

### `get_attendance`
Возвращает сводку посещаемости (всего пар, присутствовал, опоздал, отсутствовал, процент посещаемости + официальные проценты из дашборда за всё время и за месяц) и список последних пропусков/опозданий.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `recent_misses_limit` | `integer (0..100)` | `20` | Сколько последних пропусков/опозданий включить |
- **Ответ:**
  ```json
  {
    "summary": {
      "totalLessons": 120,
      "present": 108,
      "late": 4,
      "absent": 8,
      "attendancePercent": 93.3,
      "apiTotalPercent": 93,
      "apiMonthPercent": 95
    },
    "recentMisses": [
      {
        "date": "2026-12-17",
        "subject": "SQL",
        "teacher": "Петрова",
        "status": "absent",
        "lessonTheme": "Триггеры"
      }
    ]
  }
  ```

---

### `get_progress_charts`
Возвращает временные ряды с дашборда журнала для динамики среднего балла и посещаемости.

- **Тип:** `read-only`
- **Параметры:** нет
- **Ответ:** `{ "averageProgress": ..., "attendance": ... }`

---

### `get_exams`
Возвращает список предстоящих экзаменов с дашборда.

- **Тип:** `read-only`
- **Параметры:** нет
- **Ответ:**
  ```json
  {
    "count": 1,
    "exams": [
      { "spec": "ASP.NET Core", "date": "2027-01-15" }
    ]
  }
  ```

---

### `get_leaderboard`
Возвращает таблицу рейтинга в группе и/или потоке вместе с твоей текущей позицией.

- **Тип:** `read-only`
- **Параметры:**
  | Параметр | Тип | По умолчанию | Описание |
  | --- | --- | --- | --- |
  | `scope` | `"group" \| "stream" \| "both"` | `"group"` | Область рейтинга |
- **Ответ:**
  ```json
  {
    "scope": "group",
    "points": {
      "group": { "totalCount": 18, "studentPosition": 2 },
      "stream": { "totalCount": 90, "studentPosition": 7 }
    },
    "group": [
      { "id": 10, "full_name": "Иванов И.", "position": 1, "amount": 1500 }
    ]
  }
  ```

---

### `get_reviews`
Возвращает отзывы и комментарии преподавателей о студенте.

- **Тип:** `read-only`
- **Параметры:** нет
- **Ответ:** `{ "count": ..., "reviews": [...] }`
