// Shared persistence for a single existing run.jsonl. Schema-specific reducers
// and proof checks own authority; this store never launches a provider.
import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

interface JournalEvent { key: string }
export interface TaskJournalReview<State, Event> {
  event: Event;
  state: State | null;
  events: Event[];
}
export interface TaskJournalRules<State, Event extends JournalEvent> {
  assertEvent: (value: unknown) => void;
  reduce: (state: State | null, event: Event) => State;
  duplicateMatches: (saved: Event, incoming: Event) => boolean;
  check: (review: TaskJournalReview<State, Event>, phase: "read" | "append") => Promise<void>;
  beforeAppend?: () => void;
  /** Trusted authority scope for one immutable replay. Incoming append checks
   * run after this scope has completed and before any journal write. */
  withReadReview?: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Trusted scope for existing-prefix replay plus incoming proof checks.
   * It must close before any journal write, under this journal's writer lock. */
  withAppendReview?: <T>(operation: () => Promise<T>) => Promise<T>;
  /** Recheck temporal conditions after a bounded append review has closed. */
  beforeWrite?: (review: TaskJournalReview<State, Event>) => void | Promise<void>;
}

export class FileTaskJournal<State, Event extends JournalEvent> {
  private readonly path: string;
  constructor(path: string, private readonly rules: TaskJournalRules<State, Event>) {
    this.path = resolve(path);
  }

  async read(): Promise<{ state: State | null; events: Event[] }> {
    const data = await this.bytes();
    return data === null ? { state: null, events: [] } : this.readCompleteBytes(data);
  }
  private async bytes(): Promise<Buffer | null> {
    try { return await readFile(this.path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  /** Proof-aware replay of a captured complete prefix; never reads, repairs or
   * weakens the ordinary file reader's incomplete-tail rejection. */
  async readCompleteBytes(raw: Buffer): Promise<{ state: State | null; events: Event[] }> {
    const data = raw.toString("utf8");
    if (!Buffer.from(data, "utf8").equals(raw)) throw new Error("Invalid ledger UTF-8");
    if (data && !data.endsWith("\n")) throw new Error("Incomplete ledger tail; no automatic repair");
    if (!data.replace(/\n/g, "")) return { state: null, events: [] };
    const replay = () => this.replay(data);
    return this.rules.withReadReview ? this.rules.withReadReview(replay) : replay();
  }

  private async replay(data: string): Promise<{ state: State | null; events: Event[] }> {
    let state: State | null = null;
    const events: Event[] = [], keys = new Set<string>();
    for (const line of data.split("\n")) {
      if (!line) continue;
      const value: unknown = JSON.parse(line);
      this.rules.assertEvent(value);
      const event = value as Event;
      if (keys.has(event.key)) throw new Error("Task transition rejected: duplicate event key in ledger");
      keys.add(event.key);
      const next = this.rules.reduce(state, event);
      await this.rules.check(structuredClone({ event, state, events }), "read");
      state = next;
      events.push(event);
    }
    return { state, events };
  }

  async append(event: Event): Promise<State> {
    // Clone before any await: asynchronous proof checks cannot change the bytes
    // eventually written, and the caller cannot mutate an in-flight operation.
    const entry = structuredClone(event);
    this.rules.beforeAppend?.();
    this.rules.assertEvent(entry);
    await mkdir(dirname(this.path), { recursive: true });
    const lockPath = this.path + ".lock", lock = await open(lockPath, "wx");
    try {
      const prefix = await this.bytes();
      const review = async () => {
        const current = prefix === null ? { state: null, events: [] as Event[] } : await this.readCompleteBytes(prefix);
        const duplicate = current.events.find(saved => saved.key === entry.key);
        if (duplicate) {
          if (!this.rules.duplicateMatches(duplicate, entry))
            throw new Error("Task transition rejected: idempotency key reused for different action or binding");
          return { state: current.state!, duplicate: true, review: null };
        }
        const next = this.rules.reduce(current.state, entry);
        const incoming = { event: entry, state: current.state, events: current.events };
        await this.rules.check(structuredClone(incoming), "append");
        return { state: next, duplicate: false, review: incoming };
      };
      // A first create has no prefix to replay. Keep its independent incoming
      // binding check instead of adding two redundant scope boundaries.
      const hasRows = prefix?.some(byte => byte !== 10);
      const checked = this.rules.withAppendReview && hasRows ? await this.rules.withAppendReview(review) : await review();
      if (this.rules.withAppendReview) {
        const latest = await this.bytes();
        if (prefix === null ? latest !== null : latest === null || !prefix.equals(latest))
          throw new Error("Task transition rejected: journal prefix changed during append review; preserve it");
      }
      if (checked.duplicate) return checked.state;
      await this.rules.beforeWrite?.(structuredClone(checked.review!));
      const file = await open(this.path, "a");
      try { await file.writeFile(JSON.stringify(entry) + "\n", "utf8"); await file.sync(); }
      finally { await file.close(); }
      return checked.state;
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  }
}
