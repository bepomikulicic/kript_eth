import { randomUUID } from "node:crypto";
import { rename } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dataFile = process.env.PATCHBOARD_DATA_FILE ? resolve(process.env.PATCHBOARD_DATA_FILE) : join(projectRoot, ".local-data", "app.json");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupFile = join(dirname(dataFile), `app-backup-${stamp}-${randomUUID()}.json`);

try {
  await rename(dataFile, backupFile);
  console.log(`Lokalni podaci arhivirani u ${backupFile}`);
  console.log("Ponovno pokreni web poslužitelj i osvježi stranicu.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  console.log("Nema lokalnih podataka za resetiranje.");
}
