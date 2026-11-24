import { useEffect, useState } from "react";

type LogListener = () => void;

class LogStore {
  private logs: string[] = [];
  private listeners = new Set<LogListener>();

  getLogs(): string[] {
    return this.logs;
  }

  addLog(msg: string) {
    this.logs = [...this.logs, `[${new Date().toLocaleTimeString()}] ${msg}`];
    this.notify();
  }

  clear() {
    this.logs = [];
    this.notify();
  }

  subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  }
}

export const logStore = new LogStore();

export function useLogs(externalLogs?: string[]): string[] {
  const [storeLogs, setStoreLogs] = useState(() => logStore.getLogs());

  useEffect(() => {
    if (externalLogs !== undefined) return;
    return logStore.subscribe(() => {
      setStoreLogs(logStore.getLogs());
    });
  }, [externalLogs]);

  return externalLogs !== undefined ? externalLogs : storeLogs;
}
