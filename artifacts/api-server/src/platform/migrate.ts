import { readFile,readdir } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { auth } from "./auth";
import { pool, query } from "./database";

// Explicit development/self-host migration command, never an automatic production startup hook.
const { runMigrations } = await getMigrations(auth.options);
await runMigrations();
const directory=new URL("../../migrations/",import.meta.url);
for(const file of (await readdir(directory)).filter(f=>f.endsWith(".sql")).sort())await query(await readFile(new URL(file,directory),"utf8"));
await pool.end();
