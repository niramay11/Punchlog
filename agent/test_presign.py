#!/usr/bin/env python3
"""Smoke-test the presign-screenshot edge function end-to-end.

Flow:
  1. POST to presign-screenshot with an employee JWT.
  2. Generate a tiny 100x100 test JPEG.
  3. PUT it to the returned presigned URL (full).
  4. PUT it again to the thumb URL.
  5. Print the R2 keys so you can verify in the Cloudflare dashboard.

Usage:
    python test_presign.py <JWT>

Before running:
    export SUPABASE_URL="https://<your-project-ref>.supabase.co"
    export SUPABASE_ANON_KEY="<your anon/publishable key>"

Requires:
    pip install requests pillow
"""
import io
import os
import sys

import requests
from PIL import Image


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python test_presign.py <JWT>")
        print("Get a JWT by logging into the app and copying localStorage.getItem('sb-<ref>-auth-token') → access_token")
        return 1

    jwt = sys.argv[1].strip()
    supabase_url = os.environ.get("SUPABASE_URL")
    anon_key = os.environ.get("SUPABASE_ANON_KEY")
    if not supabase_url or not anon_key:
        print("ERROR: set SUPABASE_URL and SUPABASE_ANON_KEY env vars first.")
        return 1

    # 1. Presign
    print("1. Calling presign-screenshot …")
    resp = requests.post(
        f"{supabase_url}/functions/v1/presign-screenshot",
        headers={
            "Authorization": f"Bearer {jwt}",
            "apikey": anon_key,
            "Content-Type": "application/json",
        },
        json={},
        timeout=10,
    )
    print(f"   HTTP {resp.status_code}")
    if resp.status_code != 200:
        print(f"   Body: {resp.text}")
        return 1
    data = resp.json()
    print(f"   id:        {data['id']}")
    print(f"   full key:  {data['full']['key']}")
    print(f"   thumb key: {data['thumb']['key']}")
    print(f"   expires:   {data['expires_at']}")

    # 2. Build test JPEG
    print("2. Creating 100×100 test JPEG …")
    img = Image.new("RGB", (100, 100), color=(128, 64, 200))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=70)
    jpeg_bytes = buf.getvalue()
    print(f"   {len(jpeg_bytes)} bytes")

    # 3. Upload full
    print("3. PUT to full URL …")
    full_resp = requests.put(
        data["full"]["url"],
        data=jpeg_bytes,
        headers={"Content-Type": "image/jpeg"},
        timeout=15,
    )
    print(f"   HTTP {full_resp.status_code}")
    if full_resp.status_code not in (200, 204):
        print(f"   Body: {full_resp.text}")
        return 1

    # 4. Upload thumb
    print("4. PUT to thumb URL …")
    thumb_resp = requests.put(
        data["thumb"]["url"],
        data=jpeg_bytes,
        headers={"Content-Type": "image/jpeg"},
        timeout=15,
    )
    print(f"   HTTP {thumb_resp.status_code}")
    if thumb_resp.status_code not in (200, 204):
        print(f"   Body: {thumb_resp.text}")
        return 1

    print()
    print("[OK] Success - verify both objects exist in the R2 bucket:")
    print(f"    {data['full']['key']}")
    print(f"    {data['thumb']['key']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
