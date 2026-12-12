from django.contrib import admin

from .models import HistoryEntry, TransferEvent, TransferFile, TransferParticipant, TransferRoom, TransferSession


@admin.register(TransferRoom)
class RoomAdmin(admin.ModelAdmin):
    list_display = ("id", "created_at", "expires_at", "closed_at")
    exclude = ("code", "invite_hash")


@admin.register(TransferParticipant)
class ParticipantAdmin(admin.ModelAdmin):
    list_display = ("id", "room_id", "role", "approved", "last_activity_at")
    exclude = ("token_hash", "connection_id")


@admin.register(TransferSession)
class SessionAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "total_size", "confirmed_bytes", "created_at")
    list_filter = ("status",)


admin.site.register([TransferFile, TransferEvent, HistoryEntry])
