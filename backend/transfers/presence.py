from datetime import timedelta

from channels.db import database_sync_to_async
from django.db import transaction
from django.utils import timezone

from .models import TransferParticipant
from .services import membership, room_for_update

STALE_SECONDS = 55


@database_sync_to_async
@transaction.atomic
def claim(room_id, token, connection):
    member = membership(room_id, token)
    room_for_update(room_id)
    now = timezone.now()
    TransferParticipant.objects.filter(pk=member.pk).update(
        connection_id=connection, connection_seen_at=now, last_activity_at=now,
    )
    return str(member.pk), member.role


@database_sync_to_async
def current(room_id, member_id, connection, *, touch=False):
    now = timezone.now()
    queryset = TransferParticipant.objects.filter(
        pk=member_id, room_id=room_id, connection_id=connection,
        room__expires_at__gt=now, room__closed_at=None,
    )
    if touch and not queryset.update(connection_seen_at=now, last_activity_at=now):
        return None
    return queryset.values("approved", "role").first()


@database_sync_to_async
def active_peer(room_id, member_id):
    return TransferParticipant.objects.filter(
        room_id=room_id, approved=True,
        connection_seen_at__gt=timezone.now() - timedelta(seconds=STALE_SECONDS),
    ).exclude(pk=member_id).exclude(connection_id="").values_list("connection_id", flat=True).first()


@database_sync_to_async
def release(member_id, connection):
    return TransferParticipant.objects.filter(pk=member_id, connection_id=connection).update(
        connection_id="", connection_seen_at=None,
    )
