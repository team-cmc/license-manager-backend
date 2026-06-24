const { Pool } = require('pg');

const pool = new Pool({
    host: process.env.PGHOST,
    port: process.env.PGPORT,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDB
});

pool.on('connect', () => console.log('Database connected'));

module.exports = {
    query: (text, params) => pool.query(text, params),
    connect: () => pool.connect(),
};