import type { Sql } from 'postgres';

export interface LoginRole {
  name: string;
  password: string;
  /** NOLOGIN group roles from migration 0001 whose grants this login receives (D-P1-07). */
  groups: string[];
  connectionLimit: number;
}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Creates or updates least-privilege login roles (D-RW-05). Idempotent: an existing role gets
 * the current password (so rotating the variable rotates the role), its group memberships and
 * its connection limit. Runs as the database owner from the API's pre-deploy step. Passwords
 * are sent as literals quoted by the server (`format %L`) and never logged.
 */
export async function ensureLoginRoles(sql: Sql, roles: LoginRole[]): Promise<string[]> {
  const done: string[] = [];
  for (const role of roles) {
    for (const id of [role.name, ...role.groups]) {
      if (!IDENT.test(id)) throw new Error(`invalid role name: ${id}`);
    }
    if (role.password.length < 24) throw new Error(`password for ${role.name} is too short`);
    await sql.begin(async (tx) => {
      for (const group of role.groups) {
        const [g] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${group}`;
        if (!g) await tx.unsafe(`CREATE ROLE ${group} NOLOGIN`);
      }
      const [exists] = await tx`SELECT 1 FROM pg_roles WHERE rolname = ${role.name}`;
      const [built] = await tx<{ stmt: string }[]>`
        SELECT format(
          ${exists ? 'ALTER ROLE %I WITH LOGIN PASSWORD %L CONNECTION LIMIT %s' : 'CREATE ROLE %I WITH LOGIN PASSWORD %L CONNECTION LIMIT %s'},
          ${role.name}::text, ${role.password}::text, ${role.connectionLimit}::int
        ) AS stmt`;
      if (!built) throw new Error('could not build the role statement');
      await tx.unsafe(built.stmt);
      for (const group of role.groups) await tx.unsafe(`GRANT ${group} TO ${role.name}`);
    });
    done.push(role.name);
  }
  return done;
}

/** The two runtime logins, from the API service's variables (docs/deploy.md). */
export function runtimeRolesFromEnv(env: NodeJS.ProcessEnv): LoginRole[] {
  const api = env.TATVA_API_DB_PASSWORD;
  const worker = env.TATVA_WORKER_DB_PASSWORD;
  if (!api || !worker) {
    throw new Error('TATVA_API_DB_PASSWORD and TATVA_WORKER_DB_PASSWORD are required');
  }
  return [
    { name: 'tatva_api', password: api, groups: ['tatva_app', 'tatva_admin'], connectionLimit: 30 },
    { name: 'tatva_worker_svc', password: worker, groups: ['tatva_worker'], connectionLimit: 10 },
  ];
}
