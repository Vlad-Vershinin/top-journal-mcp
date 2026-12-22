# AGENTS.md — Контекст проекта `top-journal-mcp` для ИИ-агентов

Этот файл объясняет устройство репозитория, критические инварианты, протокол работы с API `msapi.top-academy.ru/api/v2` и правила внесения изменений.

---

## 1. Что это за проект

`top-journal-mcp` — локальный **MCP-сервер (stdio)** на TypeScript (Node.js >= 20, ESM, `@modelcontextprotocol/sdk`, `zod`), оборачивающий REST API студенческого журнала Компьютерной Академии TOP (`https://msapi.top-academy.ru/api/v2`).

Транспорт: **stdio** (`StdioServerTransport`). Вся бизнес-логика отделена от транспорта в `src/server.ts`, поэтому при необходимости поверх `createTopJournalServer(client)` можно подключить и Streamable HTTP.

---

## 2. Карта файлов

| Файл | Назначение |
| --- | --- |
| `src/index.ts` | Entrypoint (`#!/usr/bin/env node`). Загружает `.env` (сначала из корня проекта, затем fallback на `cwd`), создаёт `TopJournalClient` и подключает `McpServer` к `StdioServerTransport`. |
| `src/config.ts` | Чтение env (`TOP_JOURNAL_USERNAME`, `TOP_JOURNAL_PASSWORD`, `TOP_JOURNAL_TOKEN`, `TOP_JOURNAL_APP_KEY`, `TOP_JOURNAL_API_URL`, `TOP_JOURNAL_DOWNLOAD_DIR`, `TOP_JOURNAL_TIMEOUT_MS`). |
| `src/types.ts` | TypeScript-интерфейсы сырых ответов API (`Raw*`) и нормализованных структур (`Normalized*`, `AttendanceSummary`), а также union-типы статусов и типов ДЗ. |
| `src/formatters.ts` | Чистые функции (без I/O): конвертация статусов/типов ДЗ, расчёт границ недели/месяца, валидация `YYYY-MM-DD` и `HH:MM`, нормализация профиля/расписания/ДЗ, фильтрация и агрегация оценок и посещаемости. |
| `src/api/client.ts` | `TopJournalClient` + `TopJournalApiError`. Авторизация, кэш JWT, single-flight релогин (`loginPromise`) при `401/403`, JSON и `multipart/form-data` запросы, скачивание файлов, таймауты через `AbortController`. |
| `src/server.ts` | `createTopJournalServer(client)` — регистрация всех 14 инструментов через `server.registerTool(...)` (не deprecated `server.tool()`), Zod-схемы, MCP `annotations`, единые обёртки `ok()` / `fail()`. |
| `tests/client.test.ts` | Юнит-тесты `TopJournalClient` с подменой `fetch` (в конструктор передаётся `fetchImpl`). |
| `tests/formatters.test.ts` | Юнит-тесты всех чистых функций из `src/formatters.ts`. |
| `docs/TOOLS.md` | Подробный справочник всех MCP-инструментов, их параметров и форматов ответов. |

---

## 3. Критические инварианты (не нарушать!)

1. **Никогда не пиши в `stdout`.**  
   `stdout` полностью занят JSON-RPC фреймами MCP stdio. Любые логи, отладочные сообщения и ошибки — **только через `console.error(...)` (`stderr`)**.
2. **ESM-импорты с `.js`.**  
   Проект использует `"type": "module"` и `"moduleResolution": "NodeNext"`. Все локальные импорты в `src/*.ts` и `tests/*.ts` обязаны заканчиваться на `.js` (например, `import { loadConfig } from "./config.js";`).
3. **Не задавай `Content-Type` вручную для `FormData`.**  
   В `TopJournalClient.requestJson` при передаче `formDataFactory` заголовок `Content-Type` намеренно опущен, чтобы встроенный `fetch` сам сгенерировал `multipart/form-data; boundary=...`.
4. **Заголовки веб-клиента обязательны.**  
   API `msapi.top-academy.ru` может отвечать `403` без `Origin: https://journal.top-academy.ru`, `Referer: https://journal.top-academy.ru/` и браузерного `User-Agent`. Они централизованы в `TopJournalClient.getBaseHeaders()`.
5. **Безопасность кред и секретов.**  
   Никогда не коммить `.env`, реальные логины, пароли, JWT-токены или скачанные файлы из `downloads/`. Тесты всегда используют синтетические данные и mock `fetch`.
6. **Используй `server.registerTool(...)` и корректные `annotations`.**  
   Для read-операций ставь `readOnlyHint: true`, для write — `readOnlyHint: false`, для удаления (`delete_homework_submission`) — `destructiveHint: true`. Ошибки возвращай через `fail(error)` (`isError: true`) без голых stack trace.

---

## 4. Справочник по API `msapi.top-academy.ru/api/v2`

| Метод и путь | Назначение | Ключевые детали |
| --- | --- | --- |
| `POST /auth/login` | Логин | JSON: `{ application_key, id_city: null, username, password }` → `{ access_token }` |
| `GET /settings/user-info` | Профиль и группы | `gaming_points`: `type 1` = кристаллы, `type 2` = топкоины |
| `POST /settings/change-current-group` | Смена группы | JSON: `{ id_tgroups: number }` |
| `GET /schedule/operations/get-by-date?date_filter=YYYY-MM-DD` | Расписание на день | Массив уроков |
| `GET /schedule/operations/get-by-date-range?date_start=...&date_end=...` | Расписание за период | Используется для `week`, `month`, `range` |
| `GET /homework/operations/list?page=1&status={s}&type={t}` | Список ДЗ/лаб | `status`: `0` overdue, `1` checked, `2` pending, `3` active, `5` deleted; `type`: `0` ДЗ, `1` лабы |
| `GET /count/homework?type={t}` | Счётчики ДЗ | Массив `{ counter_type, counter }` |
| `POST /homework/operations/create` | Сдача ДЗ | `multipart/form-data`: `id` (assignment id), `answerText`, `spentTimeHour`, `spentTimeMin`, `file` (опционально) |
| `POST /homework/operations/delete` | Удаление сданного ДЗ | `multipart/form-data`: `id` = **`homework_stud.id`** (`submissionId`), **не** ID задания! |
| `GET /progress/operations/student-visits` | Посещения и оценки | `status_was`: `1` был, `2` опоздал, `0` отсутствовал; оценки: `class_work_mark`, `home_work_mark`, `lab_work_mark`, `control_work_mark`, `final_work_mark` |
| `GET /dashboard/progress/attendance-statistic` | Сводка посещаемости | `{ statTotal, statMonth }` |
| `GET /dashboard/chart/average-progress` | График среднего балла | Временной ряд |
| `GET /dashboard/chart/attendance` | График посещаемости | Временной ряд |
| `GET /dashboard/info/future-exams` | Предстоящие экзамены | Массив экзаменов |
| `GET /dashboard/progress/leader-group` / `leader-stream` | Рейтинг | Топ студентов |
| `GET /dashboard/progress/leader-group-points` / `leader-stream-points` | Позиция студента | `{ totalCount, studentPosition }` |
| `GET /reviews/index/list` | Отзывы преподавателей | Массив отзывов |

---

## 5. Как добавлять новый инструмент (чек-лист)

1. Добавь сырой и (если нужно) нормализованный тип в `src/types.ts`.
2. Добавь метод в `TopJournalClient` (`src/api/client.ts`), используя `this.requestJson(...)`.
3. Вынеси чистую трансформацию/фильтрацию в `src/formatters.ts`.
4. Зарегистрируй инструмент в `src/server.ts` через `server.registerTool(...)` с Zod-схемой, описанием параметров и `annotations`.
5. Добавь юнит-тесты в `tests/client.test.ts` и/или `tests/formatters.test.ts`.
6. Обнови `docs/TOOLS.md` и таблицу в `README.md`.
7. Прогони проверку (раздел 6).

---

## 6. Команды проверки

```powershell
npm run typecheck   # Проверка типов (tsc --noEmit)
npm test            # Все юнит-тесты (vitest run)
npm run build       # Сборка dist/
```

### Smoke-тест stdio-протокола (PowerShell)

```powershell
$init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}'
$notif = '{"jsonrpc":"2.0","method":"notifications/initialized"}'
$list = '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
"$init`n$notif`n$list`n" | node dist/index.js
```

В `stdout` должны прийти только валидные JSON-RPC ответы (без постороннего текста).

---

## 7. Подсказки для агента при использовании MCP-инструментов

- Перед сдачей ДЗ (`submit_homework`) сначала вызови `get_homework(status="active")` (или `overdue`), чтобы получить точный `id` задания и убедиться, что оно ещё не сдано.
- Для удаления отправленного решения (`delete_homework_submission`) бери `submission.submissionId` из `get_homework(status="pending")`, а не `item.id`.
- Перед вызовом `submit_homework` или `delete_homework_submission` лучше явно подтверждать действие с пользователем (это write/destructive операции в реальном журнале).
- Если пользователь спрашивает расписание «на эту неделю» или «на месяц» — используй `get_schedule` с `mode="week"` / `mode="month"` вместо множества вызовов `mode="day"`.
