// src/hooks/useTwinStream.ts
// WebSocket client for the shared digital twin (/ws/twin): frames down, commands up.
import { useCallback, useEffect, useRef, useState } from "react";
import type { AckMessage, Command, ErrorMessage, Frame, Series, TwinMessage } from "@api/twinTypes";

export type ConnectionStatus = "connecting" | "open" | "reconnecting";

/** Line loading per tick, for the inspector's sparkline. */
export interface TickSample {
  runId: number;
  tick: number;
  simTime: string;
  loading: Series;
  loadingEst: Series;
}

const HISTORY_TICKS = 60;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 15_000;

function defaultUrl(): string {
  const scheme = window.location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${window.location.host}/ws/twin`;
}

function append(history: TickSample[], frame: Frame): TickSample[] {
  const last = history[history.length - 1];
  if (last && last.runId === frame.run_id && last.tick === frame.tick) return history; // paused frames repeat
  const kept = last && last.runId === frame.run_id ? history : []; // a reset starts a new run
  const sample = {
    runId: frame.run_id,
    tick: frame.tick,
    simTime: frame.sim_time,
    loading: frame.line_loading_pct,
    loadingEst: frame.line_loading_pct_est,
  };
  return [...kept, sample].slice(-HISTORY_TICKS);
}

export function useTwinStream(url: string = defaultUrl()) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [history, setHistory] = useState<TickSample[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [retryInMs, setRetryInMs] = useState<number | null>(null);
  const [reply, setReply] = useState<AckMessage | ErrorMessage | null>(null);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let disposed = false;
    let attempt = 0;
    let timer: number | undefined;

    const connect = () => {
      setStatus(attempt === 0 ? "connecting" : "reconnecting");
      setRetryInMs(null);
      const socket = new WebSocket(url);
      socketRef.current = socket;
      socket.onopen = () => {
        attempt = 0;
        setStatus("open");
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        let message: TwinMessage;
        try {
          message = JSON.parse(event.data) as TwinMessage;
        } catch {
          return;
        }
        if (message.type === "frame") {
          setFrame(message);
          setHistory((previous) => append(previous, message));
        } else {
          setReply(message);
        }
      };
      // An error is always followed by close, so reconnecting is handled there only.
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        if (disposed) return;
        const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt);
        const delay = Math.round(base * (0.75 + Math.random() * 0.5)); // jitter: clients don't retry in step
        attempt += 1;
        setStatus("reconnecting");
        setRetryInMs(delay);
        timer = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [url]);

  /** Queue a command for the next tick. Returns false when the socket is not open. */
  const send = useCallback((command: Command): boolean => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(command));
    return true;
  }, []);

  return { frame, history, status, retryInMs, reply, send };
}
