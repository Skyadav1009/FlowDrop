import base64
import hashlib
import hmac
import time

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.api import PublicAPIView
from . import services
from .models import HistoryEntry, TransferSession
from .permissions import RoomCapability
from .serializers import (
    DecisionSerializer, FileUpdateSerializer, IceConfigSerializer, JoinSerializer,
    RoomCreateSerializer, RoomCredentialSerializer, RoomSerializer, TransferSerializer,
)

ROOM_TOKEN = OpenApiParameter("X-Room-Token", str, OpenApiParameter.HEADER, required=True)


def notify(room_id):
    async_to_sync(get_channel_layer().group_send)(f"room.{room_id}", {"type": "room.changed"})


def room_response(member, status=200, **credentials):
    data = RoomSerializer(services.room_snapshot(member)).data
    response = Response({**data, **credentials}, status=status)
    response["Cache-Control"] = "no-store"
    return response


class CreateRoomView(PublicAPIView):
    throttle_scope = "rooms"

    @extend_schema(request=RoomCreateSerializer, responses={201: RoomCredentialSerializer})
    def post(self, request):
        serializer = RoomCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        member, capability, invitation = services.create_room(request.user, **serializer.validated_data)
        return room_response(member, 201, token=capability, invitation=invitation)


class JoinRoomView(PublicAPIView):
    throttle_scope = "pair"

    @extend_schema(request=JoinSerializer, responses={201: RoomCredentialSerializer})
    def post(self, request):
        serializer = JoinSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        member, capability = services.join_room(request.user, **serializer.validated_data)
        notify(member.room_id)
        return room_response(member, 201, token=capability)


class RoomAuthorizedView(PublicAPIView):
    authentication_classes = []
    permission_classes = [RoomCapability]
    throttle_scope = "control"


class RoomView(RoomAuthorizedView):
    @extend_schema(parameters=[ROOM_TOKEN], responses=RoomSerializer)
    def get(self, request, room_id):
        return room_response(self.member)

    @extend_schema(parameters=[ROOM_TOKEN], responses={204: None})
    def delete(self, request, room_id):
        services.close_room(self.member)
        notify(room_id)
        return Response(status=204)


class DecisionView(RoomAuthorizedView):
    @extend_schema(parameters=[ROOM_TOKEN], request=DecisionSerializer, responses=RoomSerializer)
    def post(self, request, room_id):
        serializer = DecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        services.decide(self.member, **serializer.validated_data)
        notify(room_id)
        return room_response(self.member)


class ApprovedRoomView(RoomAuthorizedView):
    requires_approval = True


class TransferRoomView(ApprovedRoomView):
    @extend_schema(parameters=[ROOM_TOKEN], responses=TransferSerializer)
    def get(self, request, room_id, transfer_id):
        return Response(TransferSerializer(services.get_transfer(self.member.room, transfer_id)).data)


class TransferActionView(ApprovedRoomView):
    @extend_schema(parameters=[ROOM_TOKEN], request=None, responses=TransferSerializer)
    def post(self, request, room_id, transfer_id, action):
        if action not in services.TRANSITIONS:
            raise ValidationError("Unknown transfer action.")
        session = services.transfer_action(self.member, transfer_id, action)
        notify(room_id)
        return Response(TransferSerializer(session).data)


class FileUpdateView(ApprovedRoomView):
    @extend_schema(parameters=[ROOM_TOKEN], request=FileUpdateSerializer, responses=TransferSerializer)
    def post(self, request, room_id, transfer_id):
        serializer = FileUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        session = services.record_file(self.member, transfer_id, **serializer.validated_data)
        return Response(TransferSerializer(session).data)


class FileSkipView(ApprovedRoomView):
    @extend_schema(parameters=[ROOM_TOKEN], request=None, responses=TransferSerializer)
    def post(self, request, room_id, transfer_id, file_id):
        session = services.skip_queued_file(self.member, transfer_id, file_id)
        notify(room_id)
        return Response(TransferSerializer(session).data)


class HistoryView(ListAPIView):
    serializer_class = TransferSerializer

    def get_queryset(self):
        queryset = TransferSession.objects.filter(historyentry__user=self.request.user)
        status = self.request.query_params.get("status")
        if status:
            if status not in TransferSession.Status.values:
                raise ValidationError({"status": "Unknown status."})
            queryset = queryset.filter(status=status)
        return queryset.prefetch_related("files")


class HistoryDeleteView(PublicAPIView):
    permission_classes = [IsAuthenticated]

    @extend_schema(responses={204: None})
    def delete(self, request, transfer_id):
        HistoryEntry.objects.filter(user=request.user, transfer_id=transfer_id).delete()
        return Response(status=204)


class IceView(ApprovedRoomView):
    throttle_scope = "ice"
    requires_approval = True

    @extend_schema(parameters=[ROOM_TOKEN], responses=IceConfigSerializer)
    def get(self, request, room_id):
        servers = [{"urls": settings.STUN_URLS}] if settings.STUN_URLS else []
        if settings.TURN_ENABLED and settings.TURN_URLS and settings.TURN_SHARED_SECRET:
            expires = int(time.time()) + settings.TURN_CREDENTIAL_SECONDS
            username = f"{expires}:{self.member.id}"
            mac = hmac.new(settings.TURN_SHARED_SECRET.encode(), username.encode(), hashlib.sha1)
            servers.append({
                "urls": settings.TURN_URLS, "username": username,
                "credential": base64.b64encode(mac.digest()).decode(),
            })
        response = Response({"iceServers": servers})
        response["Cache-Control"] = "no-store"
        return response


class HealthView(PublicAPIView):
    authentication_classes = []

    @extend_schema(responses={200: dict})
    def get(self, request):
        return Response({"status": "ok"})
