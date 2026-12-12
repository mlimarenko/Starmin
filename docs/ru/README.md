# Документация Starmin

[![Версия](https://img.shields.io/github/v/release/mlimarenko/starmin?style=flat-square&logo=github&color=16855b)](https://github.com/mlimarenko/starmin/releases)
[![Загрузки pipingspace/starmin](https://img.shields.io/docker/pulls/pipingspace/starmin?style=flat-square&logo=docker&logoColor=white&color=2496ed)](https://hub.docker.com/r/pipingspace/starmin)

[English](../../README.md)

Starmin — панель администрирования и личная веб-почта для почтового сервера
[Stalwart](https://stalw.art). Один процесс обслуживает два интерфейса: панель
для администраторов и веб-почту для владельцев ящиков. Каталог, письма и
настройки сервера остаются в Stalwart; Starmin обращается к ним через API
Stalwart.

## Запуск и эксплуатация

- [Установка и первый запуск](./INSTALL.md): требования, установщик, адреса,
  OAuth для веб-почты, обратный прокси.
- [Эксплуатация](./OPERATIONS.md): роли, обслуживание ящиков и очереди,
  резервное копирование, обновление и диагностика.

## Устройство и контракты

- [Развёртывание](../deployment.md): слушатели, пути, публичные адреса,
  callbacks и health checks.
- [Настройки](../configuration.md): ключи конфигурации, секреты и отчёты об
  ошибках.
- [Архитектура](../architecture.md): как Starmin связан со Stalwart и PostgreSQL.
- [Личная веб-почта](../webmail.md): вход через native OAuth, состав функций и
  границы клиента.
- [Аутентификация](../authentication.md): разделение интерфейсов, учётные записи
  операторов и права.
- [API-токены и клиенты](../api-tokens.md): REST, MCP и токены с ограниченными
  правами.
- [Формат Sieve-скрипта](../sieve-format.md): как хранятся правила доставки.
- [Контракт таблиц](../table-query.md): фильтры, сортировка и фасеты списков.

Английские версии этих документов лежат в каталоге [`docs/`](../).
