"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

export function useResource<T>(path: string, refreshEvery = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy) return;
      busy = true;
      try {
        const result = await api<T>(path, { signal: controller.signal });
        if (!controller.signal.aborted) { setData(result); setError(""); }
      } catch (failure) {
        if (!controller.signal.aborted) setError((failure as Error).message);
      } finally {
        busy = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const timer = refreshEvery ? window.setInterval(load, refreshEvery) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [path, revision, refreshEvery]);
  return { data, error, loading, retry };
}

export function useAction(update?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function run<T>(action: () => Promise<T>, success?: string | ((value: T) => string)) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await action();
      if (success) setMessage(typeof success === "function" ? success(result) : success);
      update?.();
      window.dispatchEvent(new Event("growthos:refresh"));
      return result;
    } catch (failure) {
      setError((failure as Error).message);
      return undefined;
    } finally { setBusy(false); }
  }
  return { busy, error, message, run };
}
