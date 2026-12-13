import base64
import json
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import AnonymousUser
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from transfers import services
from transfers.models import TransferParticipant, TransferRoom

API = "/api/v1/"
ORIGIN = "http://localhost:5173"
METADATA = {"files": [{"name": "demo.txt", "size": 10485760}]}


class RoomTests(TestCase):
    def setUp(self):
        cache.clear()
        self.browser = APIClient()

    def room(self):
        response = self.browser.post(API + "rooms/", METADATA, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return response.data

    def join(self, room):
        return self.browser.post(API + "rooms/join/", {"code": room["code"]}, format="json")

    def decide(self, room, receiver, approve=True):
        return self.browser.post(
            API + f"rooms/{room['id']}/decision/",
            {"participant_id": receiver["participant_id"], "approve": approve},
            HTTP_X_ROOM_TOKEN=room["token"], format="json",
        )

    def test_guest_capabilities_and_sender_confirmation(self):
        room = self.room()
        self.assertRegex(room["code"], r"^[0-9]{6}$")
        url = API + f"rooms/{room['id']}/"
        self.assertEqual(self.browser.get(url).status_code, 403)
        self.assertEqual(self.browser.get(url, HTTP_X_ROOM_TOKEN=self.room()["token"]).status_code, 403)
        joined = self.join(room)
        self.assertEqual(joined.status_code, 201, joined.data)
        receiver = joined.data
        self.assertIsNone(receiver["transfer"])
        self.assertEqual(self.join(room).status_code, 409)
        self.assertEqual(self.browser.get(url + "ice-servers/", HTTP_X_ROOM_TOKEN=receiver["token"]).status_code, 403)
        self.assertEqual(self.decide(room, receiver).status_code, 200)
        result = self.browser.get(url, HTTP_X_ROOM_TOKEN=receiver["token"])
        self.assertEqual(result.data["transfer"]["files"][0]["name"], "demo.txt")
        self.assertEqual(self.browser.delete(url + "ice-servers/", HTTP_X_ROOM_TOKEN=room["token"]).status_code, 405)
        self.assertEqual(self.browser.delete(url, HTTP_X_ROOM_TOKEN=receiver["token"]).status_code, 403)
        self.assertEqual(self.browser.delete(url, HTTP_X_ROOM_TOKEN=room["token"]).status_code, 204)
        self.assertEqual(self.browser.get(url, HTTP_X_ROOM_TOKEN=receiver["token"]).status_code, 410)

    def test_rejection_releases_slot_without_reusing_credential(self):
        room = self.room()
        rejected = self.join(room).data
        self.assertEqual(self.decide(room, rejected, False).status_code, 200)
        new_receiver = self.join(room).data
        self.assertNotEqual(rejected["token"], new_receiver["token"])
        self.assertEqual(self.decide(room, rejected).status_code, 404)
        response = self.browser.get(API + f"rooms/{room['id']}/", HTTP_X_ROOM_TOKEN=rejected["token"])
        self.assertEqual(response.status_code, 403)

    def test_invitation_and_expiry(self):
        room = self.room()
        bad = self.browser.post(API + "rooms/join/", {"code": "123x"}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("code", bad.data)
        request = {"room_id": room["id"], "invitation": room["invitation"]}
        wrong = self.browser.post(API + "rooms/join/", {**request, "invitation": services.token()}, format="json")
        self.assertEqual(wrong.status_code, 404)
        self.assertEqual(self.browser.post(API + "rooms/join/", request, format="json").status_code, 201)
        TransferRoom.objects.filter(pk=room["id"]).update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.join(room).status_code, 404)
        response = self.browser.get(API + f"rooms/{room['id']}/", HTTP_X_ROOM_TOKEN=room["token"])
        self.assertEqual(response.status_code, 410)

    @override_settings(TURN_ENABLED=True, TURN_URLS=["turn:example.test"], TURN_SHARED_SECRET="test-only")
    def test_ice_credentials_require_membership(self):
        room = self.room()
        url = API + f"rooms/{room['id']}/ice-servers/"
        self.assertEqual(self.browser.get(url).status_code, 403)
        response = self.browser.get(url, HTTP_X_ROOM_TOKEN=room["token"])
        self.assertEqual(response.status_code, 200)
        server = response.data["iceServers"][-1]
        self.assertTrue(server["username"].endswith(room["participant_id"]))
        self.assertNotEqual(server["credential"], "test-only")

    @override_settings(TURN_ENABLED=True, TURN_URLS=[], TURN_SHARED_SECRET="", XIRSYS_IDENT="test-ident",
                       XIRSYS_SECRET="test-account-secret", XIRSYS_CHANNEL="flowdrop", TURN_CREDENTIAL_SECONDS=3600,
                       STUN_URLS=["stun:local.test"])
    @patch("transfers.ice.http.client.HTTPSConnection")
    def test_xirsys_ice_issues_and_reuses_temporary_credentials_for_approved_members(self, https):
        server = {"urls": ["turns:relay.example.test:443?transport=tcp"], "username": "temporary-user",
                  "credential": "temporary-password"}
        connection = https.return_value
        upstream = connection.getresponse.return_value
        upstream.status = 200
        upstream.read.return_value = json.dumps({"s": "ok", "v": {"iceServers": [
            {**server, "unused": "test-account-secret"},
        ]}}).encode()

        room = self.room()
        receiver = self.join(room).data
        url = API + f"rooms/{room['id']}/ice-servers/"
        self.assertEqual(self.browser.get(url).status_code, 403)
        self.assertEqual(self.browser.get(url, HTTP_X_ROOM_TOKEN=receiver["token"]).status_code, 403)
        https.assert_not_called()
        self.assertEqual(self.decide(room, receiver).status_code, 200)

        for _ in range(2):
            response = self.browser.get(url, HTTP_X_ROOM_TOKEN=receiver["token"])
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Cache-Control"], "no-store")
            self.assertEqual(response.data["iceServers"], [{"urls": ["stun:local.test"]}, server])

        https.assert_called_once_with("global.xirsys.net", timeout=4)
        authorization = base64.b64encode(b"test-ident:test-account-secret").decode("ascii")
        connection.request.assert_called_once_with(
            "PUT", "/_turn/flowdrop?webrtc=1&expire=3600",
            headers={"Authorization": f"Basic {authorization}", "Accept": "application/json"},
        )
        connection.close.assert_called_once()

    @override_settings(TURN_ENABLED=True, TURN_URLS=[], TURN_SHARED_SECRET="", XIRSYS_IDENT="test-ident",
                       XIRSYS_SECRET="test-account-secret", XIRSYS_CHANNEL="flowdrop", STUN_URLS=["stun:local.test"])
    @patch("transfers.ice.http.client.HTTPSConnection")
    def test_xirsys_timeouts_and_error_responses_keep_direct_ice_available(self, https):
        connection = https.return_value
        upstream = connection.getresponse.return_value
        room = self.room()
        url = API + f"rooms/{room['id']}/ice-servers/"
        scenarios = [(TimeoutError, None, None), (None, 429, b""), (None, 200, b'{"s":"ok","v":{}}')]
        for error, status, body in scenarios:
            with self.subTest(error=error, status=status, body=body):
                connection.request.side_effect = error
                upstream.status = status
                upstream.read.return_value = body
                with self.assertLogs("transfers.ice", level="WARNING"):
                    response = self.browser.get(url, HTTP_X_ROOM_TOKEN=room["token"])
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data["iceServers"], [{"urls": ["stun:local.test"]}])
        self.assertEqual(https.call_count, len(scenarios))

    def test_limits_and_database_roles(self):
        room = self.room()
        link = API + f"rooms/{room['id']}/"
        for _ in range(12):
            response = self.browser.post(API + "rooms/join/", {"code": "bad"}, format="json")
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.join(room).status_code, 429)
        self.assertEqual(self.browser.get(link).status_code, 403)
        model = TransferRoom.objects.get(pk=room["id"])
        with self.assertRaises(IntegrityError), transaction.atomic():
            TransferParticipant.objects.create(room=model, role="sender", token_hash="duplicate-role")

    def test_file_lifecycle_and_idempotence(self):
        room = self.room()
        receiver = self.join(room).data
        self.decide(room, receiver)
        transfer = room["transfer"]
        base = API + f"rooms/{room['id']}/transfers/{transfer['id']}/"
        sender_header = {"HTTP_X_ROOM_TOKEN": room["token"]}
        receiver_header = {"HTTP_X_ROOM_TOKEN": receiver["token"]}
        metadata = {"file_id": transfer["files"][0]["id"], "offset": 1024, "result": "progress"}
        self.assertEqual(self.browser.post(base + "files/", metadata, format="json", **sender_header).status_code, 403)
        self.assertEqual(self.browser.post(base + "files/", metadata, format="json", **receiver_header).status_code, 200)
        for action in ("pause", "pause", "resume"):
            response = self.browser.post(base + f"actions/{action}/", {}, format="json", **sender_header)
            self.assertEqual(response.status_code, 200, response.data)
        complete = {**metadata, "result": "completed", "checksum": "a" * 64}
        self.assertEqual(self.browser.post(base + "files/", complete, format="json", **receiver_header).status_code, 409)
        complete["offset"] = METADATA["files"][0]["size"]
        for _ in range(2):
            response = self.browser.post(base + "files/", complete, format="json", **receiver_header)
            self.assertEqual(response.data["status"], "completed")
        self.assertEqual(self.browser.post(base + "actions/resume/", {}, format="json", **sender_header).status_code, 409)
        self.assertEqual(self.browser.get(base.replace(str(transfer["id"]), str(uuid4())),
                                          **sender_header).status_code, 404)

    def test_sender_can_only_skip_future_files(self):
        creation = self.browser.post(
            API + "rooms/", {"files": [{"name": "head", "size": 1}, {"name": "future", "size": 2}]},
            format="json",
        )
        room = creation.data
        receiver = self.join(room).data
        self.decide(room, receiver)
        transfer = room["transfer"]
        head, future = transfer["files"]
        base = API + f"rooms/{room['id']}/transfers/{transfer['id']}/files/"
        sender_header = {"HTTP_X_ROOM_TOKEN": room["token"]}
        self.assertEqual(self.browser.post(base + f"{head['id']}/skip/", **sender_header).status_code, 409)
        self.assertEqual(
            self.browser.post(base + f"{future['id']}/skip/", HTTP_X_ROOM_TOKEN=receiver["token"]).status_code,
            403,
        )
        for _ in range(2):
            response = self.browser.post(base + f"{future['id']}/skip/", **sender_header)
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(response.data["files"][1]["status"], "skipped")


class AccountTests(TestCase):
    def setUp(self):
        cache.clear()
        self.browser = APIClient()
        self.details = {"username": "demo", "email": "demo@example.test", "password": "test-pass-uncommon-27"}

    def register(self):
        result = self.browser.post(API + "auth/register/", self.details, format="json", HTTP_ORIGIN=ORIGIN)
        self.assertEqual(result.status_code, 201, result.data)
        cookie = result.cookies["flowdrop_refresh"]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Strict")
        return result.data["access"]

    def test_login_rotate_logout_profile(self):
        access = self.register()
        self.assertEqual(self.browser.get(API + "users/me/", HTTP_AUTHORIZATION=f"Bearer {access}").data["username"], "demo")
        self.assertEqual(self.browser.post(API + "auth/refresh/", HTTP_ORIGIN="https://wrong.test").status_code, 403)
        first = self.browser.cookies["flowdrop_refresh"].value
        refresh = self.browser.post(API + "auth/refresh/", HTTP_ORIGIN=ORIGIN)
        self.assertEqual(refresh.status_code, 200, refresh.data)
        self.assertNotEqual(first, refresh.cookies["flowdrop_refresh"].value)
        self.assertEqual(self.browser.post(API + "auth/logout/", HTTP_ORIGIN=ORIGIN).status_code, 204)
        self.assertEqual(self.browser.post(API + "auth/refresh/", HTTP_ORIGIN=ORIGIN).status_code, 401)
        data = {key: self.details[key] for key in ("username", "password")}
        self.assertEqual(self.browser.post(API + "auth/login/", data, format="json", HTTP_ORIGIN=ORIGIN).status_code, 200)

    def test_history_isolation_and_deletion(self):
        jwt = self.register()
        header = {"HTTP_AUTHORIZATION": f"Bearer {jwt}"}
        services.create_room(AnonymousUser(), METADATA["files"])
        room = self.browser.post(API + "rooms/", METADATA, format="json", **header).data
        self.assertEqual(self.browser.get(API + "history/", **header).data["count"], 1)
        response = self.browser.delete(API + f"history/{room['transfer']['id']}/", **header)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(self.browser.get(API + "history/", **header).data["count"], 0)
        self.assertTrue(TransferRoom.objects.filter(pk=room["id"]).exists())
