import base64
import hashlib
import hmac
import http.client
import json
import logging
import re
import time
from urllib.parse import quote

from django.conf import settings
from django.core.cache import cache


logger = logging.getLogger(__name__)
XIRSYS_HOST = "global.xirsys.net"
MAX_ICE_RESPONSE_BYTES = 64 * 1024


def ice_servers(participant_id):
    servers = [{"urls": settings.STUN_URLS}] if settings.STUN_URLS else []
    if not settings.TURN_ENABLED:
        return servers
    if settings.TURN_URLS and settings.TURN_SHARED_SECRET:
        expires = int(time.time()) + settings.TURN_CREDENTIAL_SECONDS
        username = f"{expires}:{participant_id}"
        mac = hmac.new(settings.TURN_SHARED_SECRET.encode(), username.encode(), hashlib.sha1)
        return servers + [{
            "urls": settings.TURN_URLS, "username": username,
            "credential": base64.b64encode(mac.digest()).decode(),
        }]
    return servers + xirsys_servers(participant_id)


def xirsys_servers(participant_id):
    ident, secret, channel = settings.XIRSYS_IDENT, settings.XIRSYS_SECRET, settings.XIRSYS_CHANNEL
    if not ident or not secret or not re.fullmatch(r"[A-Za-z0-9_-]+", channel):
        logger.warning("Xirsys TURN requires an account ident, secret, and channel name.")
        return []
    lifetime = min(21600, max(1, settings.TURN_CREDENTIAL_SECONDS))
    config_id = hashlib.sha256(json.dumps([ident, secret, channel, lifetime]).encode()).hexdigest()
    cache_key = f"flowdrop:xirsys:{config_id}:{participant_id}"
    if (servers := cache.get(cache_key)) is not None:
        return servers

    # A fixed HTTPS host avoids forwarding account credentials to redirect destinations.
    connection = http.client.HTTPSConnection(XIRSYS_HOST, timeout=4)
    try:
        auth = base64.b64encode(f"{ident}:{secret}".encode()).decode("ascii")
        connection.request(
            "PUT", f"/_turn/{quote(channel, safe='')}?webrtc=1&expire={lifetime}",
            headers={"Authorization": f"Basic {auth}", "Accept": "application/json"},
        )
        response = connection.getresponse()
        if response.status != 200:
            logger.warning("Xirsys TURN credential request returned HTTP %d.", response.status)
            return []
        body = response.read(MAX_ICE_RESPONSE_BYTES + 1)
        if len(body) > MAX_ICE_RESPONSE_BYTES:
            logger.warning("Xirsys TURN credential response exceeded the size limit.")
            return []
        servers = parse_xirsys_servers(json.loads(body))
    except (OSError, http.client.HTTPException, ValueError):
        logger.warning("Xirsys TURN credential request failed.")
        return []
    finally:
        connection.close()
    if not servers:
        logger.warning("Xirsys TURN response did not contain usable relay credentials.")
        return []
    cache.set(cache_key, servers, min(300, lifetime // 2))
    return servers


def parse_xirsys_servers(payload):
    if not isinstance(payload, dict) or payload.get("s") != "ok" or not isinstance(payload.get("v"), dict):
        return []
    servers = payload["v"].get("iceServers")
    if not isinstance(servers, list):
        return []
    relay = []
    for server in servers:
        if not isinstance(server, dict):
            continue
        urls, username, credential = server.get("urls"), server.get("username"), server.get("credential")
        if isinstance(urls, str):
            urls = [urls]
        if not isinstance(urls, list) or not all(isinstance(value, str) and value for value in (username, credential)):
            continue
        urls = [url for url in urls if isinstance(url, str) and url.startswith(("stun:", "turn:", "turns:"))]
        if any(url.startswith(("turn:", "turns:")) for url in urls):
            relay.append({"urls": urls, "username": username, "credential": credential})
    return relay
