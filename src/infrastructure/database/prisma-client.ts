import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { env } from "../config/env";

interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

function parseDatabaseUrl(rawUrl: string): DatabaseConfig {
  const cleaned = rawUrl.trim().replace(/^['"]|['"]$/g, "");

  // 1. Intentar parser estándar URL de WHATWG
  try {
    const parsed = new URL(cleaned);
    const database = parsed.pathname.replace(/^\//, "");
    if (parsed.hostname && database) {
      return {
        host: parsed.hostname,
        port: Number(parsed.port || 3306),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database,
      };
    }
  } catch {
    // Falla si la contraseña contiene caracteres reservados como '/' o '#' sin codificar
  }

  // 2. Fallback con Regex para URLs con caracteres especiales sin URL-encoding en la contraseña
  const regex = /^(?:mysql|mariadb):\/\/(?<user>[^:]+):(?<password>.+)@(?<host>[^:/]+)(?::(?<port>\d+))?\/(?<database>[^?]+)(?:\?.*)?$/;
  const match = cleaned.match(regex);

  if (match?.groups?.user && match.groups.password && match.groups.host && match.groups.database) {
    const { user, password, host, port, database } = match.groups;
    return {
      host,
      port: Number(port || 3306),
      user: decodeURIComponent(user),
      password: decodeURIComponent(password),
      database,
    };
  }

  throw new Error(
    `No se pudo interpretar DATABASE_URL. Verifica el formato 'mysql://usuario:password@host:3306/base_datos'. Si la contraseña tiene '/', reemplázalo por '%2F'.`
  );
}

function createAdapter() {
  const config = parseDatabaseUrl(env.DATABASE_URL);
  return new PrismaMariaDb({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: 10,
    allowPublicKeyRetrieval: true,
    connectTimeout: 10000,
    acquireTimeout: 15000,
  });
}

export const prisma = new PrismaClient({ adapter: createAdapter() });

