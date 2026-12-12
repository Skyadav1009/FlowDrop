import hashlib
import json
import logging
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied

from common.api import Conflict, Gone
from .models import HistoryEntry, TransferEvent, TransferFile, TransferParticipant, TransferRoom, TransferSession
from .validators import TOKEN_PATTERN

Role = TransferParticipant.Role
Status = TransferSession.Status
audit_logger = logging.getLogger("flowdrop.audit")
FINAL = {Status.COMPLETED, Status.CANCELLED, Status.EXPIRED}
TRANSITIONS = {
    "pause": ({Status.WAITING, Status.TRANSFERRING}, Status.PAUSED),
    "resume": ({Status.PAUSED}, Status.TRANSFERRING),
    "cancel": ({Status.WAITING, Status.TRANSFERRING, Status.PAUSED}, Status.CANCELLED),
}


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def token() -> str:
    return secrets.token_urlsafe(32)


def checked_room(room):
    if room.closed_at or room.expires_at <= timezone.now():
        raise Gone()
    return room


def room_for_update(room_id):
    try:
        return checked_room(TransferRoom.objects.select_for_update().get(pk=room_id))
    except TransferRoom.DoesNotExist as exc:
        raise NotFound("Room unavailable.") from exc


def membership(room_id, capability, *, approved=False):
    if not isinstance(capability, str) or not re.fullmatch(TOKEN_PATTERN, capability):
        raise PermissionDenied("A room credential is required.")
    member = TransferParticipant.objects.select_related("room").filter(
        room_id=room_id, token_hash=digest(capability),
    ).first()
    if member is None or approved and not member.approved:
        raise PermissionDenied("Room access denied.")
    checked_room(member.room)
    return member


def add_participant(room, role, user, approved):
    capability = token()
    member = TransferParticipant.objects.create(
        room=room, role=role, token_hash=digest(capability), approved=approved,
        user=user if user.is_authenticated else None,
    )
    return member, capability


def add_history(member, transfer):
    if member.user_id:
        HistoryEntry.objects.get_or_create(
            user_id=member.user_id, transfer=transfer, defaults={"role": member.role},
        )


def audit_event(transfer, event_type):
    TransferEvent.objects.create(transfer=transfer, event_type=event_type)
    payload = json.dumps({"event": event_type, "transfer_id": str(transfer.pk)})
    transaction.on_commit(lambda: audit_logger.info(payload))


@transaction.atomic
def create_room(user, files):
    now = timezone.now()
    invitation = token()
    # Retire expired codes without deleting the rooms or recovery authorization.
    TransferRoom.objects.filter(invite_expires_at__lte=now, code__isnull=False).update(code=None)
    for _ in range(8):
        try:
            with transaction.atomic():
                room = TransferRoom.objects.create(
                    code=f"{secrets.randbelow(1_000_000):06d}",
                    invite_hash=digest(invitation),
                    invite_expires_at=now + timedelta(minutes=settings.INVITE_MINUTES),
                    expires_at=now + timedelta(hours=settings.ROOM_HOURS),
                )
            break
        except IntegrityError:
            continue
    else:
        raise Conflict("A pairing code could not be allocated. Try again.")
    sender, capability = add_participant(room, Role.SENDER, user, approved=True)
    transfer = TransferSession.objects.create(
        room=room, sender=sender, total_size=sum(file["size"] for file in files),
    )
    TransferFile.objects.bulk_create(
        TransferFile(transfer=transfer, position=index, **file) for index, file in enumerate(files)
    )
    add_history(sender, transfer)
    audit_event(transfer, "created")
    return sender, capability, invitation


@transaction.atomic
def join_room(user, *, code=None, room_id=None, invitation=None):
    query = TransferRoom.objects.select_for_update().filter(
        invite_expires_at__gt=timezone.now(), expires_at__gt=timezone.now(), closed_at=None,
    )
    room = (query.filter(code=code) if code else query.filter(
        id=room_id, invite_hash=digest(invitation),
    )).first()
    if room is None:
        raise NotFound("This pairing code or invitation is invalid or expired.")
    if room.participants.filter(role=Role.RECEIVER).exists():
        raise Conflict("This room already has a receiver.")
    return add_participant(room, Role.RECEIVER, user, approved=False)


@transaction.atomic
def decide(member, participant_id, approve):
    room = room_for_update(member.room_id)
    if member.role != Role.SENDER:
        raise PermissionDenied("Only the sender can approve a receiver.")
    receiver = room.participants.filter(pk=participant_id, role=Role.RECEIVER).first()
    if receiver is None:
        raise NotFound("This receiver is no longer in the room.")
    if receiver.approved:
        if not approve:
            raise Conflict("Close the room to revoke an approved receiver.")
        return
    if not approve:
        receiver.delete()
        return
    receiver.approved = True
    receiver.save(update_fields=["approved"])
    transfer = room.transfer
    transfer.receiver = receiver
    transfer.save(update_fields=["receiver"])
    add_history(receiver, transfer)
    audit_event(transfer, "peer_approved")


def room_snapshot(member):
    room = checked_room(member.room)
    peer = room.participants.exclude(role=member.role).first()
    approved = member.approved if member.role == Role.RECEIVER else bool(peer and peer.approved)
    return {
        "id": room.id, "role": member.role,
        "code": room.code if member.role == Role.SENDER and
        room.invite_expires_at > timezone.now() else None,
        "invite_expires_at": room.invite_expires_at, "expires_at": room.expires_at,
        "participant_id": member.id, "peer_id": peer.id if peer else None,
        "approved": approved,
        "transfer": room.transfer if member.approved else None,
    }


@transaction.atomic
def close_room(member):
    room = room_for_update(member.room_id)
    if member.role != Role.SENDER:
        raise PermissionDenied("Only the sender can close a room.")
    room.closed_at = timezone.now()
    room.code = None
    room.save(update_fields=["closed_at", "code"])
    room.participants.update(connection_id="", connection_seen_at=None)
    session = room.transfer
    if session.status not in FINAL:
        set_status(session, Status.CANCELLED)


def set_status(session, status):
    session.status = status
    if status == Status.COMPLETED:
        session.completed_at = timezone.now()
    if status == Status.TRANSFERRING and session.started_at is None:
        session.started_at = timezone.now()
    session.save(update_fields=["status", "started_at", "completed_at"])
    audit_event(session, status)


@transaction.atomic
def transfer_action(member, transfer_id, action):
    room = room_for_update(member.room_id)
    session = get_transfer(room, transfer_id)
    allowed, target = TRANSITIONS[action]
    if session.status == target:
        return session
    if session.status not in allowed:
        raise Conflict(f"Cannot {action} a {session.status} transfer.")
    set_status(session, target)
    return session


def get_transfer(room, transfer_id):
    session = TransferSession.objects.filter(room=room, id=transfer_id).first()
    if session is None:
        raise NotFound("Transfer unavailable.")
    return session


@transaction.atomic
def skip_queued_file(member, transfer_id, file_id):
    room = room_for_update(member.room_id)
    session = get_transfer(room, transfer_id)
    if member.role != Role.SENDER:
        raise PermissionDenied("Only the sender can remove a future file.")
    file = session.files.filter(pk=file_id).first()
    if file is None:
        raise NotFound("File unavailable.")
    if file.status == TransferFile.Status.SKIPPED:
        return session
    head = session.files.filter(status=TransferFile.Status.QUEUED).first()
    if session.status in FINAL or file.status != TransferFile.Status.QUEUED or not head or file.pk == head.pk:
        raise Conflict("Only a file after the current file can be removed from the queue.")
    file.status = TransferFile.Status.SKIPPED
    file.save(update_fields=["status"])
    audit_event(session, "queued_file_skipped")
    return session


@transaction.atomic
def record_file(member, transfer_id, *, file_id, offset, result, checksum="", connection_type=""):
    room = room_for_update(member.room_id)
    session = get_transfer(room, transfer_id)
    if member.role != Role.RECEIVER:
        raise PermissionDenied("Only the receiver can report verified bytes.")
    file = session.files.filter(pk=file_id).first()
    if file is None:
        raise NotFound("File unavailable.")
    if file.status != TransferFile.Status.QUEUED:
        if result == "progress" or (result == file.status and offset == file.confirmed_bytes
                                    and checksum == file.checksum):
            return session
        raise Conflict("This file has already been finalized.")
    if session.status in FINAL:
        raise Conflict("This transfer is closed.")
    if offset > file.size or result == "completed" and offset != file.size:
        raise Conflict("The reported offset does not fit this file.")
    # Metadata can move backwards after a receiver rolls back corrupt storage.
    file.confirmed_bytes = offset
    if result != "progress":
        file.status = result
        file.checksum = checksum
    file.save(update_fields=["confirmed_bytes", "status", "checksum"])
    session.confirmed_bytes = session.files.aggregate(total=Sum("confirmed_bytes"))["total"] or 0
    if connection_type:
        session.connection_type = connection_type
    session.save(update_fields=["confirmed_bytes", "connection_type"])
    if result != "progress" and not session.files.filter(status="queued").exists():
        set_status(session, Status.COMPLETED if session.files.filter(status="completed").exists()
                   else Status.CANCELLED)
    elif session.status == Status.WAITING:
        set_status(session, Status.TRANSFERRING)
    return session
