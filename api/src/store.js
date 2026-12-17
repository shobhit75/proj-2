import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export class JsonStore {
  constructor(directory) {
    this.directory = path.resolve(directory);
    this.filePath = path.join(this.directory, "state.json");
    this.queue = Promise.resolve();
  }

  async initialize(seedState) {
    await mkdir(this.directory, { recursive: true });
    try {
      await readFile(this.filePath, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await this.#atomicWrite(seedState);
    }
  }

  async read() {
    await this.queue;
    return JSON.parse(await readFile(this.filePath, "utf8"));
  }

  async update(mutator) {
    const operation = this.queue.then(async () => {
      const state = JSON.parse(await readFile(this.filePath, "utf8"));
      const result = await mutator(state);
      await this.#atomicWrite(state);
      return result === undefined ? undefined : structuredClone(result);
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async #atomicWrite(state) {
    const tempPath = this.filePath + "." + randomUUID() + ".tmp";
    const serialized = JSON.stringify(state, null, 2) + "\n";
    await writeFile(tempPath, serialized, { mode: 0o600 });
    await rename(tempPath, this.filePath);
  }
}
