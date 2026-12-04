import type { JournalChange } from "./journal-store";

export type Draft = JournalChange & { attempted?: string };
export type SaveState = "Unsaved" | "Saving" | "Saved" | "Save failed";

// One writer per editor. An acknowledgement advances only the snapshot actually sent.
export class JournalWriter {
  state: SaveState;
  conflict = false;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<boolean>;
  constructor(public draft: Draft, private send: (change: JournalChange) => Promise<void>,
    private changed: () => void, private delay = 350) {
    this.state = draft.base === draft.body ? "Saved" : "Unsaved";
  }
  edit(body: string) {
    this.draft.body = body;
    this.state = "Saving";
    this.changed();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.running) return this.running;
    this.running = this.drain().finally(() => { this.running = undefined; });
    return this.running;
  }
  private async drain() {
    try {
      while (this.draft.attempted !== undefined || this.draft.base !== this.draft.body) {
        // Replay an unacknowledged snapshot first. Both create and update are idempotent.
        const body = this.draft.attempted ?? this.draft.body;
        this.draft.attempted = body;
        this.state = "Saving";
        this.changed();
        await this.send({ key: this.draft.key, base: this.draft.base, body });
        this.draft.base = body;
        delete this.draft.attempted;
        this.conflict = false;
      }
      this.state = "Saved";
      this.changed();
      return true;
    } catch (error) {
      this.conflict = error instanceof Error && error.message === "conflict";
      this.state = "Save failed";
      this.changed();
      return false;
    }
  }
}
