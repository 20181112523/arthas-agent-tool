---
name: arthas-diagnostics
description: Java runtime diagnostics SOPs using arthas-agent-tool MCP tools (Arthas 4.3.6). Use when diagnosing JVM high CPU, slow endpoints, deadlocks, code changes not taking effect, or classloader/dependency conflicts.
---

# Arthas Java Runtime Diagnostics

Use the `arthas-agent-tool` MCP tools to diagnose running Java (JVM) processes safely and efficiently.

## Safety & Connection Rules

1. **Always start by discovering and connecting**:
   - Call `jvm_list_targets` to find the target JVM `pid` (and check whether `127.0.0.1:8563` is already attached).
   - Call `jvm_connect` with `{ pid }` (or `{ skipAttach: true }` if Arthas HTTP API is already listening).
2. **Read-only by default**:
   - Mutating / high-impact commands (`ognl`, `redefine`, `retransform`, `heapdump`, `stop`, `mc`, `vmtool`) are blocked by default.
   - Streaming commands (`watch`, `trace`, `stack`, `tt`, `dashboard`, `monitor`) automatically enforce `-n` (default 3, max 10), `-x` (default 2, max 3), timeout auto-interruption (default 15s), and output truncation (8000 chars).
3. **Prefer high-level tools over raw commands**:
   - Use `jvm_health_snapshot`, `jvm_inspect_class`, `jvm_inspect_bean`, `jvm_trace_slow`, `jvm_watch_method`, `jvm_profile_cpu` first; fall back to `jvm_exec_readonly` (including `mbean`, read-only `logger`, `stack`, `monitor`, `getstatic`) only when a specialized read-only Arthas command is needed.

---

## SOP 1: CPU 飙高（High CPU）

1. Call `jvm_health_snapshot` (`topThreads: 5`, `sampleIntervalMs: 1000`) to identify:
   - Whether GC / heap pressure is driving CPU (check `MEMORY & GC` section).
   - Which threads dominate CPU and their immediate stack frames.
2. If the hotspot is in application threads (not GC), call `jvm_profile_cpu` (`durationSec: 10`, `event: "cpu"`, `topN: 20`) to collect aggregated Top-N flamegraph stacks.
3. Inspect the top hotspot class/method with `jvm_inspect_class` (`classPattern`, `methodName`, `includeSource: true`) to confirm tight loops, regex backtracking, serialization overhead, or busy spinning.
4. If GC threads dominate CPU, run `jvm_exec_readonly` with `memory` and `jvm` to check heap utilization, Metaspace, and GC collector flags, or profile allocations with `jvm_profile_cpu` (`event: "alloc"`, `durationSec: 10`).

---

## SOP 2: 慢接口 / 响应延迟（Slow API / Latency）

1. Confirm the controller/service class and method signature using `jvm_inspect_class` (`classPattern`, `methodName`, `includeSource: false`).
2. Call `jvm_trace_slow` on the entry method with a realistic `minCostMs` (e.g. `100` or `500`), `limit: 3`, `timeoutMs: 15000`, `skipJdkMethod: true`.
3. Drill down into the slowest sub-call shown in the trace tree by running `jvm_trace_slow` on that callee class/method.
4. If latency depends on specific input arguments or downstream responses, call `jvm_watch_method` (`when: "finish"`, `express: "{params,returnObj,throwExp}"`, `condition: "#cost>100"`, `expandDepth: 2`, `limit: 3`).
5. If threads are waiting on I/O or locks rather than CPU, run `jvm_profile_cpu` (`event: "wall"`, `durationSec: 10`) to capture off-CPU wall-clock bottlenecks.

---

## SOP 3: 线程死锁 / 锁竞争（Deadlock & Lock Contention）

1. Call `jvm_health_snapshot` — the `thread -b` section immediately reports any monitor deadlocks or threads blocking the most other threads.
2. Inspect thread states distribution via `jvm_exec_readonly` with `thread --state BLOCKED` (or `thread --state WAITING`).
3. If contention is intermittent (not a permanent deadlock), run `jvm_profile_cpu` (`event: "lock"`, `durationSec: 10`, `topN: 20`) to locate the most contended monitors/locks.
4. Decompile the contending method with `jvm_inspect_class` (`classPattern`, `methodName`, `includeSource: true`) to identify lock ordering or oversized synchronized blocks.

---

## SOP 4: 代码未生效（Code Change Not Taking Effect）

1. Call `jvm_inspect_class` with `classPattern` and `methodName` (`includeSource: true`):
   - Check `sc -d` output for `code-source` (which JAR/directory the class was actually loaded from) and `classLoaderHash`.
   - Check the `jad --source-only` decompiled method body to verify whether the running bytecode matches the expected code.
2. If the code matches but behavior differs, check whether the method is actually being invoked and what arguments/return values flow through it using `jvm_watch_method` (`when: "finish"`, `limit: 3`, `expandDepth: 2`), or inspect the live Spring Bean / singleton field state directly via `jvm_inspect_bean` (`className`, `limit: 1`, `expandDepth: 2`) without waiting for traffic.
3. If Spring/AOP proxies or multiple implementations exist, run `jvm_exec_readonly` with `sc -d *<SimpleClassName>*` to verify which bean/proxy class is actually loaded and invoked.

---

## SOP 5: 类冲突（ClassNotFound / NoSuchMethodError / LinkageError）

1. Call `jvm_inspect_class` with `classPattern` and `includeClassLoader: true` (`includeSource: false`).
2. Check if multiple instances of the class appear under different `classLoaderHash` values or unexpected `code-source` JAR paths in `sc -d`.
3. Locate all JARs containing the conflicting class via `jvm_exec_readonly` with:
   - `classloader -c <classLoaderHash> -r <path/to/ClassName.class>`
4. Verify the actual method signatures present in the loaded class from `sm` output in step 1 to pinpoint version skew between compile-time and runtime dependencies.
