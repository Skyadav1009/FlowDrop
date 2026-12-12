from rest_framework import serializers

from .models import TransferFile, TransferSession
from .validators import HASH_PATTERN, MAX_SAFE_INTEGER, TOKEN_PATTERN, safe_name


class FileInputSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255)
    size = serializers.IntegerField(min_value=0, max_value=MAX_SAFE_INTEGER)
    mime_type = serializers.CharField(required=False, default="", allow_blank=True, max_length=120)

    def validate_name(self, value):
        return safe_name(value)


class RoomCreateSerializer(serializers.Serializer):
    files = FileInputSerializer(many=True, allow_empty=False, max_length=100)

    def validate_files(self, files):
        if sum(file["size"] for file in files) > MAX_SAFE_INTEGER:
            raise serializers.ValidationError("Combined size exceeds the protocol's integer range.")
        return files


class JoinSerializer(serializers.Serializer):
    code = serializers.RegexField(r"^[0-9]{6}\Z", required=False)
    room_id = serializers.UUIDField(required=False)
    invitation = serializers.RegexField(rf"^{TOKEN_PATTERN}\Z", required=False)

    def validate(self, attrs):
        if set(attrs) not in ({"code"}, {"room_id", "invitation"}):
            raise serializers.ValidationError("Supply a pairing code or a complete invitation.")
        return attrs


class DecisionSerializer(serializers.Serializer):
    participant_id = serializers.UUIDField()
    approve = serializers.BooleanField()


class FileUpdateSerializer(serializers.Serializer):
    file_id = serializers.UUIDField()
    offset = serializers.IntegerField(min_value=0, max_value=MAX_SAFE_INTEGER)
    result = serializers.ChoiceField(choices=["progress", "completed", "skipped"])
    checksum = serializers.RegexField(rf"^{HASH_PATTERN}\Z", required=False)
    connection_type = serializers.ChoiceField(choices=["direct", "relay", ""], required=False)

    def validate(self, attrs):
        if ("checksum" in attrs) != (attrs["result"] == "completed"):
            raise serializers.ValidationError("Supply the digest only when completing a file.")
        return attrs


class FileSerializer(serializers.ModelSerializer):
    class Meta:
        model = TransferFile
        fields = ("id", "position", "name", "size", "mime_type", "status", "confirmed_bytes",
                  "checksum")


class TransferSerializer(serializers.ModelSerializer):
    files = FileSerializer(many=True, read_only=True)

    class Meta:
        model = TransferSession
        fields = ("id", "room_id", "total_size", "confirmed_bytes", "status", "connection_type",
                  "created_at", "started_at", "completed_at", "files")


class RoomSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    role = serializers.ChoiceField(choices=["sender", "receiver"])
    code = serializers.CharField(allow_null=True)
    invite_expires_at = serializers.DateTimeField()
    expires_at = serializers.DateTimeField()
    participant_id = serializers.UUIDField()
    peer_id = serializers.UUIDField(allow_null=True)
    approved = serializers.BooleanField()
    transfer = TransferSerializer(allow_null=True)


class RoomCredentialSerializer(RoomSerializer):
    token = serializers.CharField()
    invitation = serializers.CharField(required=False)


class IceConfigSerializer(serializers.Serializer):
    iceServers = serializers.ListField(child=serializers.DictField())
