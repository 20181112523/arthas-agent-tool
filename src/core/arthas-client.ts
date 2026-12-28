import { DEFAULT_TIMEOUT_MS } from './config.js';

export interface ArthasApiResponse {
  state?: string;
  sessionId?: string;
  consumerId?: string;
  message?: string;
  body?: {
    jobId?: number;
    jobStatus?: string;
    command?: string;
    timeExpired?: boolean;
    results?: ArthasResultItem[];
  };
}

export interface ArthasResultItem {
  type?: string;
  jobId?: number;
  [key: string]: unknown;
}

export interface ExecCommandOptions {
  timeoutMs?: number;
  useAsyncSession?: boolean;
  pollIntervalMs?: number;
}

export interface ExecCommandResult {
  command: string;
  state: string;
  timedOut: boolean;
  interrupted: boolean;
  results: ArthasResultItem[];
  rawMessage?: string;
  durationMs: number;
}

export class ArthasHttpClient {
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;

  public constructor(apiUrl: string, fetchImpl: typeof fetch = globalThis.fetch) {
    this.apiUrl = apiUrl;
    this.fetchImpl = fetchImpl;
  }

  public getApiUrl(): string {
    return this.apiUrl;
  }

  private async post(
    payload: Record<string, unknown>,
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<ArthasApiResponse> {
    const response = await this.fetchImpl(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Math.max(timeoutMs, 1_000)),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Arthas HTTP API error (${response.status} ${response.statusText}): ${text}`);
    }

    return (await response.json()) as ArthasApiResponse;
  }

  public async ping(timeoutMs = 3_000): Promise<boolean> {
    try {
      const res = await this.post(
        {
          action: 'exec',
          command: 'version',
          execTimeout: timeoutMs,
        },
        timeoutMs + 1_000,
      );
      return res.state === 'SUCCEEDED' || res.state === 'SCHEDULED' || res.body !== undefined;
    } catch {
      return false;
    }
  }

  public async initSession(): Promise<{ sessionId: string; consumerId: string }> {
    const res = await this.post({ action: 'init_session' }, 5_000);
    if (!res.sessionId || !res.consumerId) {
      throw new Error(`Failed to initialize Arthas session: ${JSON.stringify(res)}`);
    }
    return {
      sessionId: res.sessionId,
      consumerId: res.consumerId,
    };
  }

  public async interruptJob(sessionId: string): Promise<boolean> {
    try {
      const res = await this.post({ action: 'interrupt_job', sessionId }, 5_000);
      return res.state === 'SUCCEEDED';
    } catch {
      return false;
    }
  }

  public async closeSession(sessionId: string): Promise<void> {
    try {
      await this.post({ action: 'close_session', sessionId }, 5_000);
    } catch {
      // Best-effort cleanup
    }
  }

  public async exec(command: string, options: ExecCommandOptions = {}): Promise<ExecCommandResult> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (options.useAsyncSession) {
      return this.execViaAsyncSession(command, timeoutMs, options.pollIntervalMs ?? 250);
    }
    return this.execSync(command, timeoutMs);
  }

  private async execSync(command: string, timeoutMs: number): Promise<ExecCommandResult> {
    const started = Date.now();
    const res = await this.post(
      {
        action: 'exec',
        command,
        execTimeout: timeoutMs,
      },
      timeoutMs + 5_000,
    );

    const results = Array.isArray(res.body?.results) ? res.body.results : [];
    const timedOut = Boolean(res.body?.timeExpired) || res.state === 'TIMEOUT';

    return {
      command,
      state: res.state ?? 'UNKNOWN',
      timedOut,
      interrupted: false,
      results,
      rawMessage: res.message,
      durationMs: Date.now() - started,
    };
  }

  private async execViaAsyncSession(
    command: string,
    timeoutMs: number,
    pollIntervalMs: number,
  ): Promise<ExecCommandResult> {
    const started = Date.now();
    const { sessionId, consumerId } = await this.initSession();
    const collected: ArthasResultItem[] = [];
    let timedOut = false;
    let interrupted = false;
    let finalState = 'SUCCEEDED';

    try {
      const submitRes = await this.post(
        {
          action: 'async_exec',
          command,
          sessionId,
        },
        5_000,
      );

      if (submitRes.state === 'FAILED' || submitRes.state === 'REFUSED') {
        return {
          command,
          state: submitRes.state,
          timedOut: false,
          interrupted: false,
          results: Array.isArray(submitRes.body?.results) ? submitRes.body.results : [],
          rawMessage: submitRes.message,
          durationMs: Date.now() - started,
        };
      }

      const deadline = started + timeoutMs;

      while (true) {
        const pullRes = await this.post(
          {
            action: 'pull_results',
            sessionId,
            consumerId,
          },
          5_000,
        );

        const batch = Array.isArray(pullRes.body?.results) ? pullRes.body.results : [];
        let terminated = false;

        for (const item of batch) {
          collected.push(item);
          if (item.type === 'status') {
            terminated = true;
          }
        }

        const jobStatus = pullRes.body?.jobStatus;
        if (terminated || jobStatus === 'TERMINATED' || jobStatus === 'STOPPED') {
          break;
        }

        if (Date.now() >= deadline) {
          timedOut = true;
          finalState = 'TIMEOUT';
          interrupted = await this.interruptJob(sessionId);
          // Pull one final batch after interrupt so partial results are not lost
          try {
            const finalPull = await this.post(
              { action: 'pull_results', sessionId, consumerId },
              3_000,
            );
            if (Array.isArray(finalPull.body?.results)) {
              collected.push(...finalPull.body.results);
            }
          } catch {
            // Ignore final pull failure
          }
          break;
        }

        await new Promise((r) => setTimeout(r, pollIntervalMs));
      }
    } finally {
      await this.closeSession(sessionId);
    }

    return {
      command,
      state: finalState,
      timedOut,
      interrupted,
      results: collected,
      durationMs: Date.now() - started,
    };
  }
}
