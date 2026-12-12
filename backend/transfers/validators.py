import json
import re
import unicodedata
from uuid import UUID

MAX_SAFE_INTEGER = 2**53 - 1
TOKEN_PATTERN = r"[A-Za-z0-9_-]{43}"
HASH_PATTERN = r"[a-f0-9]{64}"
SIGNAL_LIMIT = 48 * 1024
NEGOTIATION_TYPES = {"offer", "answer", "ice_candidate"}


def safe_name(value: str) -> str:
    name = unicodedata.normalize("NFC", value)
    name = "".join("_" if c in '<>:"/\\|?*' or unicodedata.category(c).startswith("C") else c
                   for c in name).strip(" .")
    if not name:
        name = "download"
    if re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])", name.split(".")[0], re.I):
        name = "_" + name
    return name[:240]


def parse_signal(text: str) -> dict:
    if len(text.encode("utf-8")) > SIGNAL_LIMIT:
        raise ValueError("Signaling message exceeds the limit.")
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ValueError("Expected a signaling object.")
    kind = value.get("type")
    if not isinstance(kind, str):
        raise ValueError("Expected a signaling event type.")
    if kind == "join_room":
        expected = {"type", "token"}
        valid = isinstance(value.get("token"), str) and re.fullmatch(TOKEN_PATTERN, value["token"])
    elif kind in ("heartbeat", "reconnect", "peer_ready"):
        expected, valid = {"type"}, True
    elif kind in NEGOTIATION_TYPES:
        expected = {"type", "generation", "payload"}
        try:
            valid = str(UUID(value["generation"])) == value["generation"]
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise ValueError("Invalid negotiation ID.") from exc
        data = value.get("payload")
        valid = valid and isinstance(data, dict)
        if valid and kind in ("offer", "answer"):
            valid = (
                set(data) == {"type", "sdp"} and data["type"] == kind
                and isinstance(data["sdp"], str) and data["sdp"].startswith("v=0")
            )
        elif valid:
            valid = (
                set(data) <= {"candidate", "sdpMid", "sdpMLineIndex", "usernameFragment"}
                and isinstance(data.get("candidate"), str) and len(data["candidate"]) <= 2048
                and (data.get("sdpMLineIndex") is None or
                     type(data["sdpMLineIndex"]) is int and 0 <= data["sdpMLineIndex"] <= 8)
                and all(
                    data.get(key) is None or isinstance(data[key], str) and len(data[key]) <= 256
                    for key in ("sdpMid", "usernameFragment")
                )
            )
    else:
        raise ValueError("Unknown signaling event.")
    if not valid or set(value) != expected:
        raise ValueError("Invalid signaling payload.")
    return value
