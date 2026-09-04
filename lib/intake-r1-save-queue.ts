import type { IntakeR1Input, IntakeR1State, IntakeR1Step } from "./intake-r1";

export type IntakeR1DraftSnapshot = {
  sequence: number;
  currentStep: IntakeR1Step;
  input: IntakeR1Input;
};

export type IntakeR1DraftSaveRequest = IntakeR1DraftSnapshot & {
  expectedVersion: number;
};

export class IntakeR1DraftPersistenceError extends Error {
  constructor(
    readonly code: string,
    readonly remoteState: IntakeR1State | null = null,
  ) {
    super(code);
    this.name = "IntakeR1DraftPersistenceError";
  }
}

type IntakeR1DraftSaveQueueHooks = {
  onBusyChange?: (busy: boolean) => void;
  onConfirmed?: (state: IntakeR1State, snapshot: IntakeR1DraftSnapshot) => void;
  onRebased?: (state: IntakeR1State) => void;
  onFailure?: (
    error: IntakeR1DraftPersistenceError,
    retainedSnapshot: IntakeR1DraftSnapshot,
  ) => void;
};

function copySnapshot(snapshot: IntakeR1DraftSnapshot): IntakeR1DraftSnapshot {
  return {
    ...snapshot,
    input: {
      ...snapshot.input,
      citizenships: [...snapshot.input.citizenships],
    },
  };
}

function persistenceError(error: unknown) {
  return error instanceof IntakeR1DraftPersistenceError
    ? error
    : new IntakeR1DraftPersistenceError("INTAKE_UNAVAILABLE");
}

/**
 * Serializes full-draft CAS writes without making navigation wait for them.
 *
 * Only the newest not-yet-started snapshot is retained. Intake writes contain
 * the complete normalized draft, so replacing an older queued snapshot cannot
 * lose an answer and prevents a slow connection from creating an ever-growing
 * backlog. The active request is never run concurrently with the next request;
 * its confirmed version becomes the next request's expectedVersion.
 */
export class IntakeR1DraftSaveQueue {
  private confirmedVersion: number;
  private sequence = 0;
  private pending: IntakeR1DraftSnapshot | null = null;
  private active: Promise<void> | null = null;
  private failed = false;
  private busy = false;
  private disposed = false;

  constructor(
    initialVersion: number,
    private readonly persist: (
      request: IntakeR1DraftSaveRequest,
    ) => Promise<IntakeR1State>,
    private readonly hooks: IntakeR1DraftSaveQueueHooks = {},
  ) {
    this.confirmedVersion = initialVersion;
  }

  enqueue(currentStep: IntakeR1Step, input: IntakeR1Input) {
    const snapshot = copySnapshot({
      sequence: ++this.sequence,
      currentStep,
      input,
    });
    this.pending = snapshot;
    this.failed = false;
    this.ensureDrain();
    return snapshot.sequence;
  }

  retry() {
    if (this.disposed || !this.pending) return false;
    this.failed = false;
    this.ensureDrain();
    return true;
  }

  async flush() {
    if (this.disposed) return false;
    if (this.failed && this.pending) this.retry();
    this.ensureDrain();

    while (this.active) {
      const active = this.active;
      await active;
      if (this.active === active) await Promise.resolve();
    }
    return !this.failed && !this.pending;
  }

  setConfirmedState(state: IntakeR1State) {
    if (state.version >= this.confirmedVersion) {
      this.confirmedVersion = state.version;
    }
  }

  hasUnconfirmedChanges() {
    return this.busy || this.failed || Boolean(this.pending);
  }

  getVersion() {
    return this.confirmedVersion;
  }

  dispose() {
    this.disposed = true;
    this.pending = null;
  }

  private setBusy(next: boolean) {
    if (this.busy === next) return;
    this.busy = next;
    this.hooks.onBusyChange?.(next);
  }

  private ensureDrain() {
    if (this.disposed || this.failed || this.active || !this.pending) return;
    this.setBusy(true);
    const active = this.drain();
    this.active = active;
    void active.finally(() => {
      if (this.active !== active) return;
      this.active = null;
      if (this.disposed) {
        this.busy = false;
        return;
      }
      if (!this.failed && this.pending) {
        this.ensureDrain();
        return;
      }
      this.setBusy(false);
    });
  }

  private async drain() {
    while (!this.disposed && !this.failed && this.pending) {
      const snapshot = this.pending;
      this.pending = null;
      try {
        const state = await this.persist({
          ...copySnapshot(snapshot),
          expectedVersion: this.confirmedVersion,
        });
        if (this.disposed) return;
        this.confirmedVersion = state.version;
        this.hooks.onConfirmed?.(state, snapshot);
      } catch (caught) {
        if (this.disposed) return;
        const error = persistenceError(caught);
        if (error.remoteState) {
          this.confirmedVersion = error.remoteState.version;
          this.hooks.onRebased?.(error.remoteState);
        }
        // A snapshot queued while this request was in flight is newer and
        // already contains every preceding answer. Otherwise retain the failed
        // snapshot verbatim so retry/submit can safely resume from it.
        const retained = this.pending ?? snapshot;
        this.pending = retained;
        this.failed = true;
        this.hooks.onFailure?.(error, retained);
      }
    }
  }
}
