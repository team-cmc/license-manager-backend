#!/bin/bash
set -e

# Creates the license_service database and user, then runs migrations + seed.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    CREATE USER $PG_LICENSE_SERVICE_USER WITH PASSWORD '$PG_LICENSE_SERVICE_PASSWORD';
    CREATE DATABASE $PG_LICENSE_SERVICE_DB;
    GRANT ALL PRIVILEGES ON DATABASE $PG_LICENSE_SERVICE_DB TO $PG_LICENSE_SERVICE_USER;
    \c $PG_LICENSE_SERVICE_DB
    GRANT ALL ON SCHEMA public TO $PG_LICENSE_SERVICE_USER;
EOSQL

echo "Running schema migrations..."
psql -v ON_ERROR_STOP=1 \
     --username "$PG_LICENSE_SERVICE_USER" \
     --dbname   "$PG_LICENSE_SERVICE_DB" \
     -f /docker-entrypoint-initdb.d/sql/02-migrations.sql

echo "Seeding demo data..."
psql -v ON_ERROR_STOP=1 \
     --username "$PG_LICENSE_SERVICE_USER" \
     --dbname   "$PG_LICENSE_SERVICE_DB" \
     -f /docker-entrypoint-initdb.d/sql/03-seed-demo.sql

echo "Database initialised."
