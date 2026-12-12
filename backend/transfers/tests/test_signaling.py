from uuid import uuid4

from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from django.contrib.auth.models import AnonymousUser
from django.test import TransactionTestCase

from config.asgi import application
from transfers import services


class SignalingTests(TransactionTestCase):
    def setUp(self):
        self.sender, self.sender_token, _ = services.create_room(
            AnonymousUser(), [{"name": "a", "size": 8}],
        )
        self.receiver, self.receiver_token = services.join_room(
            AnonymousUser(), code=self.sender.room.code,
        )
        self.other, self.other_token, _ = services.create_room(
            AnonymousUser(), [{"name": "b", "size": 8}],
        )

    def websocket(self, room, origin=b"http://localhost:5173"):
        return WebsocketCommunicator(application, f"/ws/rooms/{room}/", [(b"origin", origin)])

    async def related(self, server, token):
        connected, _ = await server.connect()
        self.assertTrue(connected)
        await server.send_json_to({"type": "join_room", "token": token})
        self.assertEqual(await server.receive_json_from(), {"type": "joined"})

    def test_signaling_origin_token_and_message_routing(self):
        services.decide(self.sender, self.receiver.pk, True)
        async_to_sync(self.exercise)()

    async def exercise(self):
        room = self.sender.room_id
        blocked = self.websocket(room, b"https://untrusted.example")
        self.assertFalse((await blocked.connect())[0])
        invalid = self.websocket(room)
        await invalid.connect()
        await invalid.send_json_to({"type": "join_room", "token": self.other_token})
        self.assertEqual((await invalid.receive_output())["code"], 4403)
        await invalid.disconnect()

        sender = self.websocket(room)
        receiver = self.websocket(room)
        outsider = self.websocket(self.other.room_id)
        try:
            await self.related(sender, self.sender_token)
            await self.related(receiver, self.receiver_token)
            await self.related(outsider, self.other_token)
            self.assertEqual((await sender.receive_json_from())["type"], "peer_joined")
            await receiver.send_json_to({"type": "peer_ready"})
            self.assertEqual((await sender.receive_json_from())["type"], "peer_ready")
            offer = {"type": "offer", "generation": str(uuid4()), "payload": {"type": "offer", "sdp": "v=0\r\n"}}
            await sender.send_json_to(offer)
            self.assertEqual(await receiver.receive_json_from(), offer)
            self.assertTrue(await outsider.receive_nothing(timeout=0.15))
            await sender.send_json_to({"type": "ice_candidate", "payload": {"candidate": "x" * 50000}})
            self.assertEqual((await sender.receive_json_from())["type"], "error")
            await receiver.send_json_to(offer)
            self.assertEqual((await receiver.receive_json_from())["type"], "error")
            await sender.send_to(bytes_data=b"file data")
            self.assertEqual((await sender.receive_output())["code"], 4400)
        finally:
            await sender.disconnect()
            await receiver.disconnect()
            await outsider.disconnect()

    def test_pending_peer_cannot_negotiate_and_duplicate_is_replaced(self):
        async_to_sync(self.pending_and_duplicate)()

    async def pending_and_duplicate(self):
        sender = self.websocket(self.sender.room_id)
        receiver = self.websocket(self.sender.room_id)
        replacement = self.websocket(self.sender.room_id)
        try:
            await self.related(sender, self.sender_token)
            await self.related(receiver, self.receiver_token)
            await sender.receive_json_from()
            await receiver.send_json_to({"type": "peer_ready"})
            self.assertTrue(await sender.receive_nothing(timeout=0.15))
            await self.related(replacement, self.sender_token)
            self.assertEqual((await sender.receive_output())["code"], 4409)
        finally:
            await sender.disconnect()
            await receiver.disconnect()
            await replacement.disconnect()
