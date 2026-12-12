from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from transfers.models import TransferParticipant, TransferRoom, TransferSession


class Command(BaseCommand):
    help = "Expire rooms, clear stale presence and purge old transfer metadata."

    def add_arguments(self, parser):
        parser.add_argument("--retain-days", type=int, default=30)

    @transaction.atomic
    def handle(self, *args, **options):
        days = options["retain_days"]
        if days < 1:
            raise CommandError("Retention must be at least one day.")
        now = timezone.now()
        TransferRoom.objects.filter(invite_expires_at__lte=now).update(code=None)
        TransferParticipant.objects.filter(connection_seen_at__lte=now - timedelta(seconds=55)).update(
            connection_id="", connection_seen_at=None,
        )
        expired = TransferSession.objects.filter(
            room__expires_at__lte=now, status__in=("waiting", "transferring", "paused"),
        ).update(status="expired")
        deleted, _ = TransferRoom.objects.filter(expires_at__lte=now - timedelta(days=days)).delete()
        self.stdout.write(f"Expired {expired} sessions and deleted {deleted} related rows.")
