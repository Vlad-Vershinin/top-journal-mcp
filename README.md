# top-journal-mcp

Локальный MCP-сервер (stdio) для студенческого журнала Компьютерной Академии TOP (`journal.top-academy.ru` / `msapi.top-academy.ru/api/v2`).

## Возможности (14 MCP-инструментов)

Подробная документация по параметрам, примерам вызовов и форматам ответов — в [`docs/TOOLS.md`](docs/TOOLS.md).

### Профиль и группы
- `get_profile` — ФИО, поток, активная группа, список всех групп, топкоины, кристаллы, достижения.
- `change_current_group` — переключение активной группы (например, основная / английский).

### Расписание
- `get_schedule` — расписание занятий в режимах `day` (по умолчанию сегодня), `week` (пн–вс), `month` или `range` (`date_start`..`date_end`).

### Домашние задания и лабораторные
- `get_homework` — список ДЗ/лаб по статусу (`active`, `overdue`, `pending`, `checked`, `deleted`, `all`), типу (`homework` | `lab`), странице и фильтру предмета.
- `get_homework_counts` — счётчики ДЗ по статусам.
- `download_homework_file` — скачивание файла-условия ДЗ или загруженного решения на диск.
- `submit_homework` — сдача ДЗ: текстовый комментарий (`answer_text`) и/или файл (`file_path`), плюс опционально `spent_time` (`HH:MM`).
- `delete_homework_submission` — удаление сданного (непроверенного) решения по `submission_id` для пересдачи.

### Оценки, посещаемость, экзамены и рейтинг
- `get_grades` — все оценки с фильтрами по предмету и датам + средний балл по каждому предмету и общий.
- `get_attendance` — сводная статистика посещаемости (был / опоздал / пропустил / %) и список последних пропусков/опозданий.
- `get_progress_charts` — данные графиков среднего балла и посещаемости.
- `get_exams` — предстоящие экзамены.
- `get_leaderboard` — рейтинг в группе и/или потоке + позиция студента.
- `get_reviews` — отзывы преподавателей.

## Установка и сборка

Требуется Node.js >= 20.

```powershell
npm install
npm run build
```

## Настройка авторизации

Скопируй `.env.example` в `.env` и заполни данные от `journal.top-academy.ru`:

```env
TOP_JOURNAL_USERNAME=your_login
TOP_JOURNAL_PASSWORD=your_password
```

Альтернатива без хранения пароля — передать готовый Bearer-токен из DevTools (`TOP_JOURNAL_TOKEN=eyJ...`), но при истечении токена его придётся обновлять вручную. При использовании логина и пароля клиент сам получает JWT и автоматически перелогинивается при `401/403`.

Если TOP Academy обновит `application_key` на фронтенде, его можно переопределить через `TOP_JOURNAL_APP_KEY` (подсмотреть в DevTools → Network → `POST /api/v2/auth/login`).

## Подключение к MCP-клиенту

Пример конфигурации `mcpServers` (Antigravity, Cursor, Claude Desktop):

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

> Сервер автоматически подхватывает `.env` из корневой папки проекта (`F:/code/mcp/top-journal-mcp/.env`). При желании переменные `TOP_JOURNAL_USERNAME` / `TOP_JOURNAL_PASSWORD` можно также передать прямо в секцию `"env"` конфига MCP.

## Проверка и тесты

```powershell
npm run typecheck
npm test
npm run build
```
