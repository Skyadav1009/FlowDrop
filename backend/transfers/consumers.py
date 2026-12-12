import asyncio
import json
import time
import uuid

from channels.generic.websocket import AsyncWebsocketConsumer
from rest_framework.exceptions import APIException

from . import presence
from .validators import NEGOTIATION_TYPES, parse_signal


class RoomConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.room_id = self.scope["url_route"]["kwargs"]["room_id"]
        self.group = f"room.{self.room_id}"
        self.connection = uuid.uuid4().hex
        self.member = None
        self.role = None
        self.seen = time.monotonic()
        self.bucket = 180.0
        self.last_message = self.seen
        await self.accept()
        self.watchdog = asyncio.create_task(self.watch())

    async def watch(self):
        try:
            await asyncio.sleep(8)
            if self.member is None:
                await self.close(code=4401)
                return
            while time.monotonic() - self.seen < presence.STALE_SECONDS:
                await asyncio.sleep(5)
            await self.close(code=4408)
        except asyncio.CancelledError:
            return

    async def disconnect(self, code):
        self.watchdog.cancel()
        if self.member:
            await self.channel_layer.group_discard(self.group, self.channel_name)
            if await presence.release(self.member, self.connection):
                await self.channel_layer.group_send(self.group, {
                    "type": "room.departed", "role": self.role,
                })

    async def emit(self, message):
        await self.send(text_data=json.dumps(message))

    async def receive(self, text_data=None, bytes_data=None):
        now = time.monotonic()
        self.bucket = min(180, self.bucket + 15 * (now - self.last_message))
        self.last_message = now
        self.bucket -= 1
        if self.bucket < 0 or text_data is None:
            await self.close(code=4400)
            return
        try:
            message = parse_signal(text_data)
        except (ValueError, RecursionError):
            await self.emit({"type": "error", "message": "Invalid signaling message."})
            return
        kind = message["type"]
        if not self.member:
            if kind != "join_room":
                await self.close(code=4401)
                return
            await self.authenticate(message["token"])
            return

        self.seen = now
        if kind == "heartbeat":
            if await self.authorize(touch=True):
                await self.emit({"type": "heartbeat"})
            return
        sender_only = kind == "offer"
        receiver_only = kind in ("answer", "peer_ready")
        if kind not in NEGOTIATION_TYPES | {"peer_ready", "reconnect"} or (
            sender_only and self.role != "sender" or receiver_only and self.role != "receiver"
        ):
            await self.emit({"type": "error", "message": "This event is unavailable for your role."})
            return
        state = await self.authorize(include_peer=True)
        if not state or not state["approved"]:
            return
        peer = state["peer_connection"]
        if peer:
            await self.channel_layer.group_send(self.group, {
                "type": "room.relay", "target": peer, "message": message,
                "sender": self.connection,
            })
        elif kind in ("peer_ready", "reconnect"):
            await self.emit({"type": "peer_waiting"})

    async def authenticate(self, token):
        try:
            self.member, self.role = await presence.claim(self.room_id, token, self.connection)
        except APIException:
            await self.close(code=4403)
            return
        self.seen = time.monotonic()
        await self.channel_layer.group_add(self.group, self.channel_name)
        await self.emit({"type": "joined"})
        await self.channel_layer.group_send(self.group, {
            "type": "room.arrived", "member": self.member, "connection": self.connection,
            "role": self.role,
        })

    async def authorize(self, *, touch=False, include_peer=False):
        state = await presence.current(
            self.room_id, self.member, self.connection, touch=touch, include_peer=include_peer,
        )
        if not state:
            await self.close(code=4403)
        return state

    async def room_arrived(self, event):
        if event["connection"] == self.connection:
            return
        if event["member"] == self.member:
            if not await presence.current(self.room_id, self.member, self.connection):
                await self.close(code=4409)
            return
        if await self.authorize():
            await self.emit({"type": "peer_joined", "role": event["role"]})

    async def room_departed(self, event):
        if event["role"] != self.role and await self.authorize():
            await self.emit({"type": "peer_left", "role": event["role"]})

    async def room_changed(self, event):
        if await self.authorize():
            await self.emit({"type": "room_changed"})

    async def room_relay(self, event):
        if event["target"] != self.connection:
            return
        state = await self.authorize(include_peer=True)
        if state and state["approved"] and state["peer_connection"] == event["sender"]:
            await self.emit(event["message"])
