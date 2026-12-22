import type { ConnectionOptions } from 'mysql2/promise';

export function databaseConfig(dsn = process.env.DB_DSN): ConnectionOptions {
  if (!dsn) throw new Error('请设置 DB_DSN 环境变量，格式见 .env.example');
  // The password may contain raw @ symbols. Match the entire @tcp(...) suffix.
  const match = /^dsn:\/\/([^:\s]+):(.*)@tcp\((\[[^\]]+\]|[^():\s/]+)(?::(\d+))?\)(?:\/([^/?#\s]*))?$/.exec(
    dsn,
  );
  if (match) {
    const [, user, password, address, port = '3306', database] = match;
    if (Number(port) >= 1 && Number(port) <= 65535) {
      return {
        user,
        password,
        host: address.replace(/^\[|\]$/g, ''),
        port: Number(port),
        database: database || 'bruno',
      };
    }
  }
  // Never include the input or a parser exception containing credentials in logs.
  throw new Error('DB_DSN 格式无效，应为 dsn://用户:密码@tcp(主机:端口)/库名');
}
