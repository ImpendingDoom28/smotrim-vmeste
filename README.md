# Смотрим вместе (Smotrim VMeste)

Платформа для совместного просмотра фильмов. Пользователи создают комнаты,
приглашают друзей по ссылке и смотрят видео вместе — воспроизведение
(плей/пауза/перемотка) синхронизируется между всеми участниками в реальном
времени.

## Возможности

- **Комнаты по ссылке** — создайте комнату и отправьте друзьям ссылку вида
  `/r/{код}`. Присоединение по коду или по прямой ссылке.
- **Синхронизация воспроизведения** — любой участник может ставить на паузу,
  продолжать и перематывать. Действие мгновенно распространяется на всех.
- **Поддержка RuTube, YouTube и VK Video** — вставьте ссылку на видео с любой
  из этих платформ.
- **Загрузка своих видео** — хост может загрузить собственный файл (MP4, WebM,
  MOV, MKV). Сервер хранит его и раздаёт всем участникам с поддержкой
  перемотки (HTTP Range) — синхронизация работает как обычно.
- **Пароль на комнату** — необязательная защита паролем из 6 цифр.
- **Возобновление просмотра** — позиция воспроизведения сохраняется, поэтому
  ссылку можно открыть позже и продолжить с того же места.
- **Автоматическое истечение** — комната закрывается через 30 минут бездействия.
- **Русский интерфейс** на shadcn/ui + Tailwind CSS.

## Стек

| Слой | Технологии |
|------|-----------|
| Фронтенд | TanStack Start (React 19), TanStack Router, Tailwind CSS v4, shadcn/ui |
| Бэкенд | Fastify, `ws` (WebSocket), PostgreSQL |
| Синхронизация | WebSocket, сервер — единственный источник истины |
| Видео | Встраиваемые плееры RuTube / YouTube / VK Video + загрузка своих файлов и стриминг с сервера |

## Структура проекта

```
smotrim-vmeste/
├── apps/
│   ├── web/          # TanStack Start фронтенд (порт 3000)
│   └── server/       # Fastify + WebSocket бэкенд (порт 3001)
├── packages/
│   └── shared/       # Общие типы протокола (ClientMessage / ServerMessage)
├── docker-compose.yml
└── pnpm-workspace.yaml
```

## Запуск

### 1. Требования

- Node.js ≥ 20
- pnpm ≥ 9
- Docker (для PostgreSQL) **или** локальный PostgreSQL

### 2. База данных

**Вариант A — Docker (рекомендуется):**

```bash
pnpm db:up        # поднимает PostgreSQL на порту 5432
```

**Вариант B — локальный PostgreSQL:**

```bash
createdb smotrim
# или через psql:
#   CREATE USER smotrim WITH PASSWORD 'smotrim';
#   CREATE DATABASE smotrim OWNER smotrim;
```

Строка подключения настраивается через `DATABASE_URL`
(по умолчанию `postgres://smotrim:smotrim@localhost:5432/smotrim`).

### 3. Установка зависимостей

```bash
pnpm install
```

### 4. Запуск в режиме разработки

Запускает оба приложения параллельно:

```bash
pnpm dev
```

- Фронтенд: http://localhost:3000
- Бэкенд: http://localhost:3001 (WebSocket на `/ws`)

Или по отдельности:

```bash
pnpm dev:server   # только бэкенд
pnpm dev:web      # только фронтенд
```

## Как пользоваться

1. Откройте http://localhost:3000.
2. Нажмите **«Создать комнату»** (можно задать пароль из 6 цифр).
3. Скопируйте ссылку-приглашение и отправьте друзьям.
4. Каждый открывает ссылку, вводит имя (и пароль, если задан).
5. Хост вставляет ссылку на видео (YouTube / RuTube / VK Video).
6. Все видят одно и то же; плей/пауза/перемотка синхронизированы.

## Архитектура синхронизации

- Сервер хранит авторитетное состояние воспроизведения для каждой комнаты
  (`playing`, `position`, `updatedAt`).
- Клиент отправляет команды `play` / `pause` / `seek` с текущей позицией.
- Сервер фиксирует время и рассылает состояние всем участникам комнаты.
- При переподключении или входе в комнату клиент получает актуальное
  состояние и подстраивает плеер (включая компенсацию дрейфа при рассинхроне).
- Позиция сохраняется в PostgreSQL, поэтому комната переживает перезапуск
  сервера, а ссылка-приглашение продолжает работу.

## Замечания

- YouTube может быть недоступен в некоторых регионах/сетях — в этом случае
  используйте RuTube или VK Video.
- Для продакшена настройте `VITE_API_URL` и `VITE_WS_URL`, а также разверните
  фронтенд и бэкенд на одном домене или настройте прокси.

## Развертывание на VPS (один скрипт)

Весь процесс автоматизирован скриптом `deploy/deploy.sh`. На сервере нужен
базовый Linux (Ubuntu/Debian) с доступом в интернет.

### 1. Подготовка сервера

```bash
# Установите Node.js >= 20, pnpm и Docker (если их ещё нет):
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g pnpm
curl -fsSL https://get.docker.com | sh

#nginx (для обратного прокси):
sudo apt-get install -y nginx
```

### 2. Клонирование и первый запуск

```bash
git clone https://github.com/ImpendingDoom28/smotrim-vmeste.git
cd smotrim-vmeste

# Настройте окружение (строка подключения к БД):
cp deploy/.env.example .env   # при необходимости отредактируйте DATABASE_URL

# Развернуть всё одной командой:
sudo bash deploy/deploy.sh
```

Скрипт сам:
1. поднимет PostgreSQL через Docker Compose,
2. установит зависимости и соберёт оба приложения,
3. установит systemd-юниты (`smotrim-backend`, `smotrim-frontend`) и запустит их.

### 3. nginx (обратный прокси)

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/smotrim-vmeste
sudo ln -sf /etc/nginx/sites-available/smotrim-vmeste /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

Фронтенд, API (`/api/`) и WebSocket (`/ws`) оказываются на одном домене —
отдельная CORS-настройка не нужна. Не забудьте заменить `server_name _` на ваш
домен в `deploy/nginx.conf`.

### 4. Проверка

```bash
curl http://localhost:3001/health   # {"ok":true}
systemctl status smotrim-backend smotrim-frontend
```

### Обновление

```bash
git pull
sudo bash deploy/deploy.sh   # пересборка + перезапуск сервисов
```

### Структура deploy/

| Файл | Назначение |
|------|-----------|
| `deploy.sh` | одношаговый деплой: БД → установка → сборка → systemd |
| `install-systemd.sh` | установка systemd-юнитов с подстановкой пути репозитория |
| `smotrim-backend.service` | юнит бэкенда (Fastify + WS, порт 3001) |
| `smotrim-frontend.service` | юнит фронтенда (TanStack Start, порт 3000) |
| `nginx.conf` | конфиг обратного прокси с поддержкой WebSocket |
| `.env.example` | пример окружения для бэкенда |
| `smoke-test.sh` | локальная проверка продакшен-сборки |
