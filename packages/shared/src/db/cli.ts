import { DbEnvSchema, SeedEnvSchema, readEnv } from "../env.js";
import { setupDatabase } from "./setup.js";
import { seedDatabase } from "./seed.js";

const command = process.argv[2];
if (command === "setup") await setupDatabase(readEnv(DbEnvSchema));
else if (command === "seed") await seedDatabase(readEnv(SeedEnvSchema));
else throw new Error("usage: cli.ts setup|seed");
