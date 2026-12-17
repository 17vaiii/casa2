"""HTTP and WebSocket access to the shared twin."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from cascadeguard.twin import schema as s
from cascadeguard.twin.hub import Client, TwinHub
from cascadeguard.twin.measurements import meters

router = APIRouter()
hub = TwinHub()


@router.get("/api/twin/state", response_model=s.Frame)
async def twin_state() -> dict[str, Any]:
    try:
        return await hub.latest()
    except TimeoutError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/api/twin/meters")
async def twin_meters() -> list[dict[str, Any]]:
    """The meter list behind the ``index`` of ``inject_bad_measurement``."""
    return [{"index": c.index, "label": c.label} for c in await asyncio.to_thread(meters)]


@router.post("/api/twin/command", status_code=202)
async def twin_command(command: s.Command) -> dict[str, Any]:
    hub.submit(command)
    return {"accepted": True, "cmd": command.cmd, "applies": "next_tick"}


@router.websocket("/ws/twin")
async def twin_socket(socket: WebSocket) -> None:
    await socket.accept()
    client = hub.subscribe()
    sender = asyncio.create_task(_send(socket, client))
    try:
        while True:
            text = await socket.receive_text()
            try:
                command = s.command_adapter.validate_json(text)
            except ValidationError as exc:
                client.reply({"type": "error", "detail": exc.errors(include_url=False, include_context=False)})
                continue
            hub.submit(command)
            client.reply({"type": "ack", "cmd": command.cmd, "applies": "next_tick"})
    except WebSocketDisconnect:
        pass
    finally:
        hub.unsubscribe(client)
        sender.cancel()


async def _send(socket: WebSocket, client: Client) -> None:
    try:
        while True:
            for text in await client.drain():
                await socket.send_text(text)
    except (WebSocketDisconnect, RuntimeError):
        pass                                        # the receive loop does the clean-up
