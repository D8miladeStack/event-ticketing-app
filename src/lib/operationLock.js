export class OperationLock {
  constructor() {
    this.tails = new Map();
  }

  async run(key, operation) {
    const normalizedKey = String(key).trim().toUpperCase();
    const previous = this.tails.get(normalizedKey) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => current);
    this.tails.set(normalizedKey, queued);

    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.tails.get(normalizedKey) === queued) {
        this.tails.delete(normalizedKey);
      }
    }
  }
}
