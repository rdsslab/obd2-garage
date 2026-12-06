# Heroku process types
# web: servidor HTTP principal (puerto asignado por Heroku en $PORT)
web: node apps/shop-server/src/index.js

# worker: tareas programadas (notification-dispatch, maintenance-reminders, etc.)
# En Heroku básico se ejecuta en el mismo proceso (ver src/index.js).
# Para separar: descomenta y usa "heroku ps:scale worker=1"
# worker: node apps/shop-server/src/worker.js

# release: migraciones y tareas post-deploy (ejecutado en cada deploy)
release: node apps/shop-server/src/release.js