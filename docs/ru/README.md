# Документация Starmin

[![Версия](https://img.shields.io/github/v/release/mlimarenko/Starmin?style=flat-square&logo=github&color=16855b)](https://github.com/mlimarenko/Starmin/releases)
[![Загрузки pipingspace/starmin](https://img.shields.io/docker/pulls/pipingspace/starmin?style=flat-square&logo=docker&logoColor=white&color=2496ed)](https://hub.docker.com/r/pipingspace/starmin)

[![Stalwart 1.2.3 JMAP](https://img.shields.io/badge/Stalwart-1.2.3%20JMAP-087f8c?style=flat-square)](../webmail.md)
[![Rust 1.101.0 и Axum 0.8.9](https://img.shields.io/badge/Rust-1.101.0%20%C2%B7%20Axum%200.8.9-b84f2b?style=flat-square&logo=rust)](../../backend/Cargo.toml)
[![React 19.3.1 и TypeScript 6.0.3](https://img.shields.io/badge/React-19.3.1%20%C2%B7%20TypeScript%206.0.3-3178c6?style=flat-square&logo=react)](../../web/package.json)
[![PostgreSQL 19](https://img.shields.io/badge/PostgreSQL-19-4169e1?style=flat-square&logo=postgresql)](../../compose.yaml)
[![Nginx 1.30.9](https://img.shields.io/badge/Nginx-1.30.9-009639?style=flat-square&logo=nginx)](../../compose.yaml)
[![API REST и MCP](https://img.shields.io/badge/API-REST%20%2B%20MCP-7050ac?style=flat-square&logo=modelcontextprotocol)](../api-tokens.md)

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
