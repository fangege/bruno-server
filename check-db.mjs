import mysql from 'mysql2/promise';
import { databaseConfig } from './database.ts';

const config = databaseConfig();
let connection;
try {
  connection = await mysql.createConnection({
    ...config,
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
