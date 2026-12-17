"""One shared twin, one background loop, any number of WebSocket clients."""

from __future__ import annotations

import asyncio
from collections import deque
import json
import logging
from typing import Any, Callable

from cascadeguard.twin import schema as s
from cascadeguard.twin.engine import CorridorTwin, ForkFinished
from cascadeguard.twin.forks import ForkJob

log = logging.getLogger(__name__)
IDLE_SUSPEND_S = 60.0                   # stop ticking when nobody has listened for this long


class Client:
    """Outbox for one socket. Replies are all kept; frames are latest-only, so a slow client
    skips frames instead of holding back the loop."""

    def __init__(self) -> None:
        self._replies: deque[str] = deque()
        self._frame: str | None = None
        self._ready = asyncio.Event()

    def push_frame(self, text: str) -> None:
        self._frame = text
        self._ready.set()

    def reply(self, message: dict[str, Any]) -> None:
        self._replies.append(json.dumps(message))
        self._ready.set()

    async def drain(self) -> list[str]:
        await self._ready.wait()
        self._ready.clear()
        messages = list(self._replies)
        self._replies.clear()
        if self._frame is not None:
            messages.append(self._frame)
            self._frame = None
        return messages


class TwinHub:
    def __init__(self, factory: Callable[[], CorridorTwin] = CorridorTwin) -> None:
        self._factory = factory
        self._twin: CorridorTwin | None = None
        self._backlog: list[s.Command] = []         # commands received before the twin exists
        self._clients: set[Client] = set()
        self._task: asyncio.Task[None] | None = None
        self._last_used = 0.0

    def touch(self) -> None:
        """Start the loop if needed. Called from the event loop on every request."""
        loop = asyncio.get_running_loop()
        self._last_used = loop.time()
        if self._task is None or self._task.done() or self._task.get_loop() is not loop:
            self._task = loop.create_task(self._run())

    def submit(self, command: s.Command) -> None:
        self.touch()
        if self._twin is None:
            self._backlog.append(command)
        else:
            self._twin.enqueue(command)

    def subscribe(self) -> Client:
        client = Client()
        if self._twin is not None and (frame := self._twin.snapshot()):
            client.push_frame(json.dumps(frame))
        self._clients.add(client)
        self.touch()
        return client

    def unsubscribe(self, client: Client) -> None:
        self._clients.discard(client)

    async def latest(self, timeout: float = 60.0) -> dict[str, Any]:
        """The newest frame, waiting for the first tick if the twin has just been started."""
        self.touch()
        deadline = asyncio.get_running_loop().time() + timeout
        while self._twin is None or self._twin.snapshot() is None:
            if self._task is not None and self._task.done():
                raise TimeoutError("the twin failed to start; see the server log")
            if asyncio.get_running_loop().time() > deadline:
                raise TimeoutError("the twin has not produced a frame yet")
            await asyncio.sleep(0.05)
        return self._twin.snapshot()

    @staticmethod
    async def _run_fork(twin: CorridorTwin, job: ForkJob) -> None:
        """Forks take seconds, so they run beside the tick loop and report back through the queue."""
        twin.enqueue(ForkFinished(await asyncio.to_thread(job.run)))

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()
        if self._twin is None:
            self._twin = await asyncio.to_thread(self._factory)
            for command in self._backlog:
                self._twin.enqueue(command)
            self._backlog.clear()
        twin = self._twin
        while self._clients or loop.time() - self._last_used < IDLE_SUSPEND_S:
            started = loop.time()
            try:
                frame = await asyncio.to_thread(twin.step)
                for job in twin.take_fork_jobs():
                    loop.create_task(self._run_fork(twin, job))
                text = json.dumps(frame, allow_nan=False)
                for client in self._clients:
                    client.push_frame(text)
            except Exception:                       # one bad tick must not end the stream
                log.exception("twin tick failed")
            await asyncio.sleep(max(0.0, 1.0 / twin.speed - (loop.time() - started)))
