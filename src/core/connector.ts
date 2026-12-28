import { DEFAULT_ARTHAS_HOST, DEFAULT_ARTHAS_PORT, DEFAULT_ARTHAS_VERSION, DEFAULT_REPO_MIRROR } from './config.js';
import { attachLocalJvm, type AttachResult } from './arthas-boot.js';
import { ArthasHttpClient } from './arthas-client.js';

export type ConnectorType = 'local' | 'ssh' | 'k8s' | 'tunnel';

export interface ConnectorEndpoint {
  type: ConnectorType;
  host: string;
  port: number;
  apiUrl: string;
  pid?: number;
  targetId?: string;
}

export interface ConnectOptions {
  pid?: number;
  host?: string;
  port?: number;
  bootJar?: string;
  arthasVersion?: string;
  repoMirror?: string;
  skipAttach?: boolean;
  attachTimeoutMs?: number;
}

export interface ConnectorStatus {
  type: ConnectorType;
  connected: boolean;
  endpoint?: ConnectorEndpoint;
  lastAttach?: AttachResult;
}

/**
 * Abstraction over how arthas-agent-tool reaches an Arthas HTTP API endpoint.
 * Phase 1 provides LocalConnector; Phase 2 will extend this interface with
 * SshForwardConnector, K8sPortForwardConnector, and TunnelConnector.
 */
export interface Connector {
  readonly type: ConnectorType;
  connect(options?: ConnectOptions): Promise<ConnectorEndpoint>;
  getEndpoint(): ConnectorEndpoint | undefined;
  disconnect(): Promise<void>;
  describe(): ConnectorStatus;
}

export class LocalConnector implements Connector {
  public readonly type: ConnectorType = 'local';
  private endpoint?: ConnectorEndpoint;
  private lastAttach?: AttachResult;

  public async connect(options: ConnectOptions = {}): Promise<ConnectorEndpoint> {
    const host = options.host ?? DEFAULT_ARTHAS_HOST;
    const port = options.port ?? DEFAULT_ARTHAS_PORT;
    const apiUrl = `http://${host}:${port}/api`;

    if (options.pid !== undefined && !options.skipAttach) {
      this.lastAttach = await attachLocalJvm({
        pid: options.pid,
        host,
        port,
        bootJar: options.bootJar,
        arthasVersion: options.arthasVersion ?? DEFAULT_ARTHAS_VERSION,
        repoMirror: options.repoMirror ?? DEFAULT_REPO_MIRROR,
        timeoutMs: options.attachTimeoutMs,
      });
    } else {
      const client = new ArthasHttpClient(apiUrl);
      const reachable = await client.ping();
      if (!reachable) {
        throw new Error(
          `Arthas HTTP API is not reachable at ${apiUrl}. Provide a local JVM pid to attach, or start Arthas first.`,
        );
      }
    }

    this.endpoint = {
      type: 'local',
      host,
      port,
      apiUrl,
      pid: options.pid,
      targetId: options.pid !== undefined ? `local:${options.pid}` : `local:${host}:${port}`,
    };

    return this.endpoint;
  }

  public getEndpoint(): ConnectorEndpoint | undefined {
    return this.endpoint;
  }

  public async disconnect(): Promise<void> {
    this.endpoint = undefined;
    this.lastAttach = undefined;
  }

  public describe(): ConnectorStatus {
    return {
      type: this.type,
      connected: this.endpoint !== undefined,
      endpoint: this.endpoint,
      lastAttach: this.lastAttach,
    };
  }
}

export function createConnector(type: ConnectorType = 'local'): Connector {
  switch (type) {
    case 'local':
      return new LocalConnector();
    case 'ssh':
    case 'k8s':
    case 'tunnel':
      throw new Error(
        `Connector type "${type}" is reserved for Phase 2 (SSH/K8s port-forwarding and Tunnel Server). Use "local" in Phase 1.`,
      );
  }
}
