"""
fetch_ahmedabad_leads.py
========================
Fetches non-IT desk-job companies in Ahmedabad using the Google Places API
and exports results to ahmedabad_leads.csv

SETUP (one-time, ~10 minutes):
  1. Go to https://console.cloud.google.com/
  2. Create a project → APIs & Services → Enable "Places API"
  3. APIs & Services → Credentials → Create API Key
  4. Paste the key into API_KEY below (or set env var GOOGLE_API_KEY)
  5. pip install requests
  6. python fetch_ahmedabad_leads.py

FREE TIER: Google gives $200 credit/month.
  - Text Search:   $32 per 1,000 calls  → ~6,000 free calls/month
  - Place Details: $17 per 1,000 calls  → ~11,700 free calls/month
  This script makes ~700-900 total calls — well within free tier.
"""

import requests
import csv
import time
import os
import sys

# ── Config ────────────────────────────────────────────────────────────────────
API_KEY = os.environ.get("GOOGLE_API_KEY", "YOUR_API_KEY_HERE")
OUTPUT_FILE = "ahmedabad_leads.csv"

# Non-IT, desk-job company categories relevant to PunchLog sales
SEARCH_QUERIES = [
    # Finance & Accounting
    "chartered accountant firm Ahmedabad",
    "insurance company Ahmedabad",
    "financial services company Ahmedabad",
    "stock broking firm Ahmedabad",
    "mutual fund company Ahmedabad",
    # Trading & Textile (Ahmedabad's core industries)
    "textile company Ahmedabad",
    "garment export company Ahmedabad",
    "trading company Ahmedabad",
    "import export company Ahmedabad",
    "wholesale distributor Ahmedabad",
    # Diamond & Jewellery
    "diamond company Ahmedabad",
    "jewellery manufacturer Ahmedabad",
    # Real Estate & Construction
    "real estate company Ahmedabad",
    "property developer Ahmedabad",
    "construction company office Ahmedabad",
    # Pharma & Chemical (large desk workforce)
    "pharmaceutical company Ahmedabad",
    "chemical company Ahmedabad",
    # Logistics
    "logistics company Ahmedabad",
    "freight forwarding company Ahmedabad",
    "courier company office Ahmedabad",
    # Media & Education
    "publishing company Ahmedabad",
    "private school administration Ahmedabad",
    "coaching institute Ahmedabad",
    # Healthcare (admin staff)
    "hospital administration Ahmedabad",
    "diagnostic centre Ahmedabad",
]


# ── API Calls ─────────────────────────────────────────────────────────────────

def text_search(query: str, page_token: str = None) -> dict:
    params = {
        "query": query,
        "key": API_KEY,
        "region": "in",
    }
    if page_token:
        params["pagetoken"] = page_token
    resp = requests.get(
        "https://maps.googleapis.com/maps/api/place/textsearch/json",
        params=params,
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json()


def get_place_details(place_id: str) -> dict:
    params = {
        "place_id": place_id,
        "fields": "name,formatted_address,formatted_phone_number,website,rating,user_ratings_total,business_status,types",
        "key": API_KEY,
    }
    resp = requests.get(
        "https://maps.googleapis.com/maps/api/place/details/json",
        params=params,
        timeout=15,
    )
    resp.raise_for_status()
    return resp.json().get("result", {})


# ── Fetch Logic ───────────────────────────────────────────────────────────────

def discover_places() -> dict:
    """Run all search queries and collect unique place_ids."""
    all_places = {}  # place_id → {name, address}

    for i, query in enumerate(SEARCH_QUERIES):
        print(f"[{i+1}/{len(SEARCH_QUERIES)}] Searching: {query}")
        page_token = None
        page = 0

        while page < 3:  # up to 3 pages = 60 results per query
            try:
                data = text_search(query, page_token)
            except Exception as e:
                print(f"  ! Error: {e}")
                break

            status = data.get("status")
            if status not in ("OK", "ZERO_RESULTS"):
                print(f"  ! API status: {status} — {data.get('error_message', '')}")
                break

            for place in data.get("results", []):
                pid = place["place_id"]
                if pid not in all_places:
                    all_places[pid] = {
                        "name": place.get("name", ""),
                        "address": place.get("formatted_address", ""),
                        "query_category": query,
                    }

            page_token = data.get("next_page_token")
            page += 1

            if not page_token:
                break

            time.sleep(2)  # Google requires a short delay before next_page_token is valid

        time.sleep(0.5)

    print(f"\nDiscovered {len(all_places)} unique companies.")
    return all_places


def enrich_with_details(places: dict) -> list:
    """Fetch phone, website, and other details for each place."""
    enriched = []
    total = len(places)

    for i, (place_id, basic) in enumerate(places.items()):
        print(f"[{i+1}/{total}] Getting details: {basic['name']}")

        try:
            d = get_place_details(place_id)
        except Exception as e:
            print(f"  ! Skipping ({e})")
            enriched.append({
                "Name": basic["name"],
                "Phone": "",
                "Address": basic["address"],
                "Website": "",
                "Rating": "",
                "Reviews": "",
                "Status": "",
                "Category (Search)": basic["query_category"],
                "Types": "",
            })
            continue

        enriched.append({
            "Name": d.get("name", basic["name"]),
            "Phone": d.get("formatted_phone_number", ""),
            "Address": d.get("formatted_address", basic["address"]),
            "Website": d.get("website", ""),
            "Rating": d.get("rating", ""),
            "Reviews": d.get("user_ratings_total", ""),
            "Status": d.get("business_status", ""),
            "Category (Search)": basic["query_category"],
            "Types": ", ".join(d.get("types", [])),
        })

        time.sleep(0.15)  # gentle rate limiting

    return enriched


# ── Export ────────────────────────────────────────────────────────────────────

def save_csv(rows: list, filename: str):
    if not rows:
        print("No data to save.")
        return

    fieldnames = ["Name", "Phone", "Address", "Website", "Rating", "Reviews", "Status", "Category (Search)", "Types"]

    with open(filename, "w", newline="", encoding="utf-8-sig") as f:  # utf-8-sig = Excel-friendly BOM
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    print(f"\nSaved {len(rows)} companies → {filename}")


# ── Main ──────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    if API_KEY == "YOUR_API_KEY_HERE":
        print("ERROR: Set your Google API key.")
        print("  Option A: Edit API_KEY in this file")
        print("  Option B: set GOOGLE_API_KEY=your_key  (env var)")
        sys.exit(1)

    print("=" * 55)
    print("  PunchLog — Ahmedabad Lead Fetcher")
    print("=" * 55)

    print("\nStep 1/3 — Discovering companies via Places Text Search...")
    places = discover_places()

    print("\nStep 2/3 — Enriching with phone, website, rating...")
    rows = enrich_with_details(places)

    print("\nStep 3/3 — Saving to CSV...")
    save_csv(rows, OUTPUT_FILE)

    # Quick summary
    with_phone = sum(1 for r in rows if r["Phone"])
    with_website = sum(1 for r in rows if r["Website"])
    print(f"\nSummary:")
    print(f"  Total companies : {len(rows)}")
    print(f"  With phone      : {with_phone}")
    print(f"  With website    : {with_website}")
    print(f"\nOpen {OUTPUT_FILE} in Excel to start calling.")
