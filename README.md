---
title: CityTaxi Seversk
emoji: 🚕
colorFrom: green
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
license: mit
---

# CityTaxi — Северск

Некоммерческий сервис заказа поездок: пассажир, водитель и админка в одном контейнере.

- `/` — пассажир
- `/driver/` — водитель
- `/admin/` — панель оператора (токен в логах или в `ADMIN_TOKEN`)

База — SQLite внутри контейнера. На бесплатном CPU-спейсе диск эфемерный:
после пересборки заказы обнуляются. Для постоянного хранения нужен VPS.
