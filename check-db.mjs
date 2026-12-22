import mysql from 'mysql2/promise';

const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
  throw new Error('Missing MySQL connection settings');
}

let connection;
try {
  connection = await mysql.createConnection({
    host: DB_HOST,
    port: Number(DB_PORT || 3306),
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME || undefined,
    connectTimeout: 5000,
  });
  const [[row]] = await connection.query('SELECT DATABASE() AS db');
  console.log('Connected to MySQL. Database:', row.db ?? '(none selected)');
} catch (error) {
  console.error('MySQL connection failed:', error.code);
  process.exitCode = 1;
} finally {
  await connection?.end();
}
