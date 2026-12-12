import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q


class TransferRoom(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=6, unique=True, null=True)
    invite_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
    invite_expires_at = models.DateTimeField(db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    closed_at = models.DateTimeField(null=True)


class TransferParticipant(models.Model):
    class Role(models.TextChoices):
        SENDER = "sender"
        RECEIVER = "receiver"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.ForeignKey(TransferRoom, on_delete=models.CASCADE, related_name="participants")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    role = models.CharField(max_length=8, choices=Role.choices)
    token_hash = models.CharField(max_length=64, unique=True)
    approved = models.BooleanField(default=False)
    joined_at = models.DateTimeField(auto_now_add=True)
    last_activity_at = models.DateTimeField(auto_now_add=True)
    connection_id = models.CharField(max_length=64, blank=True)
    connection_seen_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["room", "role"], name="one_participant_per_role"),
            models.CheckConstraint(condition=Q(role__in=["sender", "receiver"]), name="valid_room_role"),
        ]


class TransferSession(models.Model):
    class Status(models.TextChoices):
        WAITING = "waiting"
        TRANSFERRING = "transferring"
        PAUSED = "paused"
        COMPLETED = "completed"
        CANCELLED = "cancelled"
        EXPIRED = "expired"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    room = models.OneToOneField(TransferRoom, on_delete=models.CASCADE, related_name="transfer")
    sender = models.ForeignKey(TransferParticipant, on_delete=models.CASCADE, related_name="+")
    receiver = models.ForeignKey(
        TransferParticipant, null=True, on_delete=models.SET_NULL, related_name="+",
    )
    total_size = models.PositiveBigIntegerField()
    confirmed_bytes = models.PositiveBigIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.WAITING)
    connection_type = models.CharField(max_length=8, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    started_at = models.DateTimeField(null=True)
    completed_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(condition=Q(confirmed_bytes__lte=F("total_size")),
                                   name="session_progress_within_size"),
        ]


class TransferFile(models.Model):
    class Status(models.TextChoices):
        QUEUED = "queued"
        COMPLETED = "completed"
        SKIPPED = "skipped"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    transfer = models.ForeignKey(TransferSession, on_delete=models.CASCADE, related_name="files")
    position = models.PositiveIntegerField()
    name = models.CharField(max_length=240)
    size = models.PositiveBigIntegerField()
    mime_type = models.CharField(max_length=120, blank=True)
    checksum = models.CharField(max_length=64, blank=True)
    confirmed_bytes = models.PositiveBigIntegerField(default=0)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["transfer", "position"], name="unique_file_position"),
            models.CheckConstraint(condition=Q(confirmed_bytes__lte=F("size")),
                                   name="file_progress_within_size"),
        ]


class TransferEvent(models.Model):
    transfer = models.ForeignKey(TransferSession, on_delete=models.CASCADE, related_name="events")
    event_type = models.CharField(max_length=24)
    created_at = models.DateTimeField(auto_now_add=True)


class HistoryEntry(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    transfer = models.ForeignKey(TransferSession, on_delete=models.CASCADE)
    role = models.CharField(max_length=8, choices=TransferParticipant.Role.choices)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "transfer"], name="unique_personal_history"),
        ]
