# top-journal-mcp

Локальный **Model Context Protocol (MCP)** сервер для студенческого журнала Компьютерной Академии TOP (`journal.top-academy.ru`).  
Позволяет ИИ-ассистентам (Antigravity, Cursor, Claude Desktop и др.) смотреть твоё расписание, оценки, посещаемость, экзамены, скачивать условия домашних заданий и даже сдавать готовые решения прямо из чата.

[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP SDK](https://img.shields.io/badge/MCP-stdio-blueviolet)](https://modelcontextprotocol.io/)
[![Tests](https://img.shields.io/badge/tests-vitest-6E9F18?logo=vitest&logoColor=white)](#разработка-и-тесты)

---

## Содержание

- [Возможности](#возможности)
- [Быстрый старт](#быстрый-старт)
- [Настройка авторизации](#настройка-авторизации)
- [Подключение к MCP-клиенту](#подключение-к-mcp-клиенту)
- [Примеры запросов к ИИ](#примеры-запросов-к-ии)
- [Архитектура проекта](#архитектура-проекта)
- [Разработка и тесты](#разработка-и-тесты)
- [Частые проблемы](#частые-проблемы)

---

## Возможности

Сервер предоставляет **14 инструментов** поверх REST API `https://msapi.top-academy.ru/api/v2`:

| Категория | Инструменты | Описание |
| --- | --- | --- |
| **Профиль** | `get_profile`, `change_current_group` | ФИО, поток, топкоины/кристаллы, список групп и переключение активной группы |
| **Расписание** | `get_schedule` | Пары на день, неделю (пн–вс), месяц или произвольный диапазон дат |
| **ДЗ и лабы (чтение)** | `get_homework`, `get_homework_counts`, `download_homework_file` | Активные, просроченные, на проверке, проверенные работы + скачивание файлов-условий |
| **ДЗ (запись)** | `submit_homework`, `delete_homework_submission` | Отправка текста/файла решения и удаление непроверенной отправки для пересдачи |
| **Успеваемость** | `get_grades`, `get_attendance`, `get_progress_charts` | Оценки с фильтрами, средний балл по предметам, статистика посещаемости, графики |
| **Экзамены и рейтинг** | `get_exams`, `get_leaderboard`, `get_reviews` | Предстоящие экзамены, рейтинг в группе/потоке, отзывы преподавателей |

Подробное описание всех параметров, типов и форматов ответов — в [`docs/TOOLS.md`](docs/TOOLS.md).  
Гайд по устройству репозитория для ИИ-агентов — в [`AGENTS.md`](AGENTS.md).

---

## Быстрый старт

Требуется **Node.js 20+**.

```powershell
git clone https://github.com/Vlad-Vershinin/top-journal-mcp.git
cd top-journal-mcp
npm install
npm run build
```

---

## Настройка авторизации

Создай файл `.env` в корне проекта (на основе [`.env.example`](.env.example)):

```env
# Вариант 1 (рекомендуется): логин и пароль от https://journal.top-academy.ru
# Сервер сам получает JWT и автоматически перелогинивается при истечении (401/403)
TOP_JOURNAL_USERNAME=your_login
TOP_JOURNAL_PASSWORD=your_password

# Вариант 2: готовый Bearer-токен из DevTools (если не хочешь хранить пароль)
# TOP_JOURNAL_TOKEN=eyJ...

# Опционально:
# TOP_JOURNAL_APP_KEY=6a56a5df2667e65aab73ce76d1dd737f7d1faef9c52e8b8c55ac75f565d8e8a6
# TOP_JOURNAL_DOWNLOAD_DIR=./downloads
# TOP_JOURNAL_TIMEOUT_MS=20000
```

> Файл `.env` добавлен в `.gitignore` и никогда не попадает в Git.

---

## Подключение к MCP-клиенту

Добавь `top-journal` в `mcpServers` своего клиента (Antigravity, Cursor, Claude Desktop):

```json
{
  "mcpServers": {
    "top-journal": {
      "command": "node",
      "args": ["F:/code/mcp/top-journal-mcp/dist/index.js"]
    }
  }
}
```

Сервер автоматически загружает `.env` из своей корневой директории независимо от `cwd` клиента.  
При желании переменные окружения можно передать и напрямую в секцию `"env"` конфига MCP.

---

## Примеры запросов к ИИ

После подключения можно писать в чате обычным языком:

- *«Какие у меня пары завтра и на этой неделе?»*
- *«Покажи все активные и просроченные домашки по C#, отсортируй по ближайшему дедлайну.»*
- *«Скачай файл-условие к ДЗ по ASP.NET и помоги разобрать требования.»*
- *«Сдай ДЗ #12345: прикрепи архив `F:/code/cs/hw10.zip`, в комментарий напиши ссылку на GitHub, затраченное время 02:00.»*
- *«Посчитай мой средний балл по каждому предмету за этот семестр и покажи пропуски.»*
- *«Когда ближайшие экзамены и на каком я месте в рейтинге группы?»*

---

## Архитектура проекта

```text
top-journal-mcp/
├── src/
│   ├── index.ts          # Точка входа stdio (загрузка .env + StdioServerTransport)
│   ├── server.ts         # Регистрация 14 MCP tools с Zod-схемами и annotations
│   ├── config.ts         # Загрузка и валидация переменных окружения
│   ├── types.ts          # Типы сырых ответов msapi.top-academy.ru и нормализованных моделей
│   ├── formatters.ts     # Чистые функции нормализации, фильтрации и расчётов
│   └── api/
│       └── client.ts     # HTTP-клиент (JWT-кэш, авто-релогин, multipart, download)
├── tests/
│   ├── client.test.ts    # Юнит-тесты API-клиента (mock fetch)
│   └── formatters.test.ts# Юнит-тесты нормализаторов и расчётов
├── docs/
│   └── TOOLS.md          # Полный справочник всех MCP-инструментов
├── AGENTS.md             # Контекст и правила работы с проектом для ИИ-агентов
└── .env.example          # Шаблон конфигурации
```

---

## Разработка и тесты

```powershell
npm run typecheck   # Проверка типов TypeScript (tsc --noEmit)
npm test            # Запуск юнит-тестов (Vitest)
npm run build       # Сборка в dist/
npm run dev         # Запуск через tsx без предварительной сборки
```

---

## Частые проблемы

- **Ошибка `401/403` при входе:** проверь `TOP_JOURNAL_USERNAME` / `TOP_JOURNAL_PASSWORD`. Если TOP Academy сменила `application_key` на фронтенде, открой `journal.top-academy.ru` → DevTools (`F12`) → Network → `POST /api/v2/auth/login`, скопируй новый `application_key` и задай `TOP_JOURNAL_APP_KEY` в `.env`.
- **Ошибка `401` при работе с `TOP_JOURNAL_TOKEN`:** JWT истёк — обнови токен или перейди на авторизацию по логину и паролю для автоматического обновления.
- **Не удаляется сданное ДЗ:** `delete_homework_submission` принимает `submission.submissionId` (`homework_stud.id`), а не общий `id` задания. Оценённые работы журнал обычно не даёт удалить.
- **Неофициальный API:** сервер использует публично исследованные эндпоинты веб-клиента `journal.top-academy.ru`. При изменении контрактов со стороны TOP Academy может потребоваться обновить маршруты в `src/api/client.ts`.
