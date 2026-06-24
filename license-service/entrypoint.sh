#!/bin/sh
# Postgres readiness is guaranteed by docker-compose depends_on (service_healthy).
# Just start the service.
echo "Starting License Service..."
exec node index.js
