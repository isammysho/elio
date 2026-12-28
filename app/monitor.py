import hashlib
import ipaddress
import json
import socket
import time
from urllib.parse import urlparse

import httpx


def validate_target(url: str):
    parsed = urlparse(url)

    if parsed.scheme != "https":
        raise ValueError("Only HTTPS targets are allowed.")

    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Invalid target URL.")

    hostname = parsed.hostname

    try:
        addresses = {
            result[4][0]
            for result in socket.getaddrinfo(
                hostname, None, type=socket.SOCK_STREAM
            )
        }
    except socket.gaierror:
        raise ValueError("Hostname could not be resolved.")

    if not addresses:
        raise ValueError("No valid IP addresses found.")

    for address in addresses:
        if not ipaddress.ip_address(address).is_global:
            raise ValueError("Private IP targets are blocked.")

    return hostname


def describe_shape(value, depth=0):
    if depth > 12:
        return "max_depth"

    if isinstance(value, dict):
        return {
            key: describe_shape(value[key], depth + 1)
            for key in sorted(value)
        }

    if isinstance(value, list):
        if not value:
            return ["empty"]
        return [describe_shape(value[0], depth + 1)]

    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, str):
        return "string"

    return "unknown"


def check_endpoint(url: str, connector_id: str | None = None, method: str = "GET"):
    hostname = validate_target(url)
    parsed = urlparse(url)

    request_url = url
    if connector_id:
        if connector_id != "YQq1WCyihWnQTgZJ8NZ4AQ" or hostname != "api.taostats.io":
            raise ValueError("Connector is not authorized for this target.")

        request_url = (
            f"http://sprite.internal/v1/gateway/custom_api/{connector_id}"
            f"{parsed.path}"
        )
        if parsed.query:
            request_url += f"?{parsed.query}"

    if method != "GET":
        raise ValueError("Only GET monitoring is currently supported.")

    started = time.perf_counter()

    try:
        with httpx.Client(
            timeout=10.0,
            follow_redirects=False,
            trust_env=False,
        ) as client:
            response = client.get(request_url)

        content_type = response.headers.get("content-type", "")
        schema_fingerprint = None
        schema_summary = None

        if "json" in content_type.lower() and len(response.content) <= 1_000_000:
            try:
                payload = response.json()
                shape = describe_shape(payload)
                schema_summary = json.dumps(shape, sort_keys=True)
                schema_fingerprint = hashlib.sha256(
                    schema_summary.encode("utf-8")
                ).hexdigest()
            except (ValueError, TypeError):
                pass

        return {
            "url": url,
            "hostname": hostname,
            "status_code": response.status_code,
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            "success": 200 <= response.status_code < 400,
            "error": None,
            "checked_at": time.time(),
            "content_type": content_type,
            "schema_fingerprint": schema_fingerprint,
            "schema_summary": schema_summary,
        }

    except httpx.HTTPError as exc:
        return {
            "url": url,
            "hostname": hostname,
            "status_code": None,
            "latency_ms": round((time.perf_counter() - started) * 1000, 2),
            "success": False,
            "error": str(exc),
            "checked_at": time.time(),
            "content_type": None,
            "schema_fingerprint": None,
            "schema_summary": None,
        }
