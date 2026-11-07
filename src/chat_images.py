"""Bounded user-selected images; no URLs, file reads, fetching or extra storage."""
import base64
import binascii
import hashlib
import re

MAX_IMAGES = 3
MAX_IMAGE_BYTES = 128 * 1024
MAX_TOTAL_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES


def validate_images(images):
    if not isinstance(images, list) or not 1 <= len(images) <= MAX_IMAGES:
        raise ValueError("Attach one to three PNG or JPEG screenshots.")
    result = []
    for image in images:
        if not isinstance(image, dict) or set(image) != {"name", "data_url"}:
            raise ValueError("Use an exact screenshot attachment.")
        name, url = image["name"], image["data_url"]
        if not isinstance(name, str) or not 1 <= len(name) <= 120 or any(ord(c) < 32 for c in name):
            raise ValueError("Use a short screenshot name.")
        if not isinstance(url, str) or len(url) > 180000:
            raise ValueError("Screenshot exceeds the attachment limit.")
        match = re.fullmatch(r"data:image/(png|jpeg);base64,([A-Za-z0-9+/]*={0,2})", url)
        if not match:
            raise ValueError("Only inline PNG/JPEG screenshots are accepted; URLs and paths are refused.")
        try:
            raw = base64.b64decode(match[2], validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("Invalid screenshot encoding.") from None
        valid = (raw.startswith(b"\x89PNG\r\n\x1a\n") and raw.endswith(b"IEND\xaeB`\x82")) if match[1] == "png" else raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9")
        if not valid or not 16 <= len(raw) <= MAX_IMAGE_BYTES:
            raise ValueError("Invalid or oversized screenshot; use the image picker to resize it.")
        result.append({"name": name, "data_url": url})
    return result


def saved_images(turn):
    diagnostic = turn.get("response_diagnostic") or {}
    if diagnostic.get("kind") != "user_image_attachments":
        return []
    return validate_images(diagnostic["images"])


def image_refs(images):
    return [{"name": image["name"], "sha256": hashlib.sha256(image["data_url"].encode()).hexdigest()}
            for image in images]
