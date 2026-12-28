export const TOOL_NAME = 'arthas-agent-tool';
export const CLI_NAME = 'arthas-tool';
export const TOOL_VERSION = '0.1.0';

export const DEFAULT_ARTHAS_VERSION = '4.3.6';
export const DEFAULT_REPO_MIRROR = 'aliyun';

export const DEFAULT_ARTHAS_HOST = '127.0.0.1';
export const DEFAULT_ARTHAS_PORT = 8563;

export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_TIMEOUT_MS = 120_000;

export const DEFAULT_LIMIT_COUNT = 3;
export const MAX_LIMIT_COUNT = 10;

export const DEFAULT_EXPAND_DEPTH = 2;
export const MAX_EXPAND_DEPTH = 3;

export const DEFAULT_MAX_OUTPUT_CHARS = 8_000;

export const ARTHAS_BOOT_DOWNLOAD_URLS = [
  'https://arthas.aliyun.com/arthas-boot.jar',
  `https://repo1.maven.org/maven2/com/taobao/arthas/arthas-boot/${DEFAULT_ARTHAS_VERSION}/arthas-boot-${DEFAULT_ARTHAS_VERSION}.jar`,
] as const;
