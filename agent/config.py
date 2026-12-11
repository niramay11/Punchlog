"""
Agent Configuration
All settings for the TimeTrack desktop agent.
Update SUPABASE_URL and SUPABASE_KEY before deployment.
"""

# Supabase connection
SUPABASE_URL = "https://wqyivpbsqlamyulboila.supabase.co"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndxeWl2cGJzcWxhbXl1bGJvaWxhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5Njc4OTUsImV4cCI6MjExMjU0Mzg5NX0.dMYSstcm6p6WJHbZHD1bwMubxT8hVIPsDZCy2MTU264"

# Test mode — set to True to run without Supabase (uses local mock storage)
TEST_MODE = False

# Idle detection (600 seconds = 10 minutes for production)
# For local testing, override with a shorter value below
IDLE_TIMEOUT_SECONDS = 600

# Override for testing — uncomment to test with shorter idle time:
# IDLE_TIMEOUT_SECONDS = 15  # 15 seconds for quick testing

# Heartbeat interval (how often agent pings the server).
# Frontend treats >180s since last_seen_at as offline (3 missed beats),
# so keep this <= 60s.
HEARTBEAT_INTERVAL_SECONDS = 60

# ── Injected-input (mouse-jiggler / activity-script) detection ──────────
# Employees can defeat idle detection by injecting synthetic input
# (Caffeine, Move Mouse, AutoHotkey, PowerShell SendKeys, pyautogui…).
# GetLastInputInfo can't tell synthetic input from real, so the agent
# never goes idle and never logs them out. Low-level hooks expose an
# "injected" flag we use to track genuine (hardware) input separately.
#
# Modes (server-overridable via get_config → "injected_input_detection_mode"):
#   "off"     — disabled; legacy behavior (OS idle clock only).
#   "shadow"  — DEFAULT. No behavior change; only LOGS when a jiggler is
#               suspected, so you can watch real data before enforcing.
#   "enforce" — idle is driven by genuine hardware input; injected input
#               no longer keeps the session "active".
# Remote Desktop sessions are auto-exempt (RDP legitimately injects input).
INJECTED_INPUT_DETECTION_MODE = "shadow"

# ── Deterrent warning popup (mouse-jiggler "we see you" nudge) ──────────
# When injected/simulated input is detected, show a non-blocking bottom-right
# toast on the employee's PC so they realise it was noticed and logged. This
# is a PURE DETERRENT — it never blocks input, never stops tracking, and is
# independent of INJECTED_INPUT_DETECTION_MODE behavior. The admin "Fake
# activity" badge still records EVERY episode regardless of this cap.
INJECTED_INPUT_WARN_USER = True        # master switch for the popup
INJECTED_INPUT_WARN_MAX_PER_DAY = 3    # "3 warnings are enough" — then go quiet
INJECTED_INPUT_WARN_TTL_SECONDS = 10   # auto-dismiss the toast after N seconds

# Per-company feature flag — set by superadmin, delivered via get_config.
# Default True so a config-fetch failure doesn't silently disable capture.
SCREENSHOTS_ENABLED = True

# Screenshot capture interval (600s = 10 min in production).
# Lower it locally for testing (e.g., 60 for 1-min intervals).
SCREENSHOT_INTERVAL_SECONDS = 600

# When True, jitter the interval by ±50% per capture (anti-gaming).
# Average capture rate stays the same; individual delays vary unpredictably.
# Admin-controlled via Settings → "Randomize screenshot timing".
SCREENSHOT_RANDOM_ENABLED = False

# Screenshot dimensions.
# The full variant is capped by total pixel AREA (not longest edge) so a
# multi-monitor stitched frame stays readable: a single 16:9 monitor lands
# ~1280-1450px wide, a dual-monitor frame ~2048px wide, triple ~2600px.
# Capping the longest edge instead would crush each screen on a wide frame.
# The thumb stays longest-edge — it's only a recognizable strip.
SCREENSHOT_FULL_MAX_AREA_PX = 1_200_000  # ~1.2 MP budget for the full frame
SCREENSHOT_FULL_MAX_PX = 1280            # legacy single-monitor cap (kept for reference)
SCREENSHOT_THUMB_MAX_PX = 240
SCREENSHOT_JPEG_QUALITY_FULL = 70
SCREENSHOT_JPEG_QUALITY_THUMB = 60

# ── Live screen view (separate TimeTrackLiveView process, not the main
# agent — see LIVE_SCREEN_VIEW_PLAN.md) ─────────────────────────────────
# Once a session is ACTIVE, how often _session_ended() re-checks the server
# for an early stop (admin clicked Stop, or the session expired). Kept fast
# on purpose — a slow value here means the agent keeps streaming/uploading
# frames for longer after the admin has already stopped watching.
LIVE_VIEW_POLL_INTERVAL_SECONDS = 4
# How often _poll_loop asks check_live_view "is anyone waiting to watch me"
# while IDLE (feature on, no session requested yet). Unlike the in-session
# check above, nothing bad happens if this is slow — worst case is a short
# delay before a newly-requested session picks up. This is the loop that
# runs 24/7 for every agent at any company with live_view enabled, so its
# cost is dominated by this value, not the in-session one: at the old 4s
# shared value it was 15 req/min/agent for however long the feature is on,
# almost all of it spent idle. 20s cuts that ~5x for a bounded, acceptable
# hit to "how fast a freshly-requested session picks up."
LIVE_VIEW_IDLE_POLL_INTERVAL_SECONDS = 20
# How often the process re-checks the per-company live_view feature flag
# while DORMANT (feature currently off). Deliberately much slower than the
# active 4s cadence — at fleet scale most companies have the feature off,
# and this is the only traffic those machines generate for live view.
LIVE_VIEW_DORMANT_RECHECK_SECONDS = 300
# Cadence of frame uploads during an active session. Tightened from 1.5s ->
# 0.75s to cut perceived lag (was ~2-4s round trip between this and the
# admin panel's own FRAME_POLL_MS poll) — roughly doubles R2 traffic per
# session, acceptable since sessions are opt-in and capped at 5 minutes.
LIVE_VIEW_FRAME_INTERVAL_SECONDS = 0.75
# Hard per-session cap regardless of admin activity (matches the backend's
# live_view_sessions.expires_at default).
LIVE_VIEW_SESSION_MAX_SECONDS = 300
# Smaller/lower-quality than periodic screenshots on purpose — this is
# uploaded roughly every 0.75s instead of every 10 minutes, so bandwidth
# per frame matters far more than per-frame fidelity.
LIVE_VIEW_MAX_AREA_PX = 900_000
LIVE_VIEW_JPEG_QUALITY = 55

# ── Realtime (websocket) streaming — the "live CCTV" path ──────────────
# Frames are pushed over Supabase Realtime broadcast (sub-second delivery)
# with the R2 presigned-PUT path kept as an automatic fallback for both
# transport failures and older admin panels that only poll R2.
LIVE_VIEW_WS_FRAME_INTERVAL_SECONDS = 0.4   # ~2.5 fps push cadence
LIVE_VIEW_R2_FALLBACK_INTERVAL_SECONDS = 3.0  # slow keep-warm uploads while WS is healthy
# WS frames get their own (smaller) budget: Supabase Realtime rejects
# messages over its payload cap (~256 KB on default plans), and base64
# inflates JPEG bytes by ~33%. 600k px @ q50 lands ~50-120 KB encoded.
LIVE_VIEW_WS_MAX_AREA_PX = 600_000
LIVE_VIEW_WS_JPEG_QUALITY = 50
# Hard client-side cap on the base64 frame payload. Realtime DROPS oversized
# messages without any local error (send is fire-and-forget), so the agent
# must enforce this itself: frames over the cap are re-captured smaller, and
# skipped if still too big. Kept under the ~256 KB server cap with headroom
# for the message envelope.
LIVE_VIEW_WS_MAX_B64_CHARS = 200_000

# ── App & website usage tracking (separate TimeTrackAppUsage process, not
# the main agent — see APP_USAGE_TRACKING_PLAN.md) ──────────────────────
# Foreground-window sampling cadence. Each tick attributes the measured
# elapsed time to whichever app owns the foreground window.
APP_USAGE_POLL_SECONDS = 2
# How often accumulated (app, hour) buckets are batched into ONE
# log_app_usage upload. At fleet scale this is the feature's entire
# steady-state request volume: 1 POST / agent / 5 min.
APP_USAGE_FLUSH_SECONDS = 300
# How often the ACTIVE tracker re-pulls check_app_usage (feature flag +
# shift calendar + idle threshold). A failed refresh keeps the last known
# calendar; a feature-off response sends the process dormant.
APP_USAGE_CONFIG_REFRESH_SECONDS = 300
# How often the DORMANT tracker re-checks the per-company app_usage flag.
# Same rationale as LIVE_VIEW_DORMANT_RECHECK_SECONDS: most companies have
# the feature off, and this is those machines' only app-usage traffic.
APP_USAGE_DORMANT_RECHECK_SECONDS = 300

# ── App & website usage tracking (separate TimeTrackAppUsage process, not
# the main agent — see APP_USAGE_TRACKING_PLAN.md) ───────────────────────
# How often the standalone tracker samples the foreground window. A few
# cheap Win32 calls per tick — keep low enough to attribute quick app
# switches, high enough to be negligible CPU.
APP_USAGE_POLL_SECONDS = 2
# How often the in-memory (app, hour) buckets are drained and uploaded as
# one batched log_app_usage call. One POST / 5 min / agent keeps fleet-wide
# request volume tiny (~33 req/s at 10k agents).
APP_USAGE_FLUSH_SECONDS = 300
# How often the tracker re-pulls check_app_usage (feature flag + shift
# calendar) while ACTIVE. Independent of the flush cadence so a shift/config
# change is picked up within minutes without waiting on a flush.
APP_USAGE_CONFIG_REFRESH_SECONDS = 300
# How often the tracker re-checks the app_usage feature flag while DORMANT
# (feature currently off). Slow on purpose — at fleet scale most companies
# have the feature off, and this is the only traffic those machines generate.
APP_USAGE_DORMANT_RECHECK_SECONDS = 300

# ── AI tool usage tracking (separate TimeTrackAiUsage process, not the main
# agent and not the app-usage tracker — see ai_usage_process.py) ─────────
# Foreground sampling cadence. Each tick attributes the measured elapsed time
# to the tier(s) that apply (active / background / present).
AI_USAGE_POLL_SECONDS = 5
# How often the process table is re-scanned for AI tools + per-process CPU
# deltas. Much heavier than a foreground read, so it runs on its own slower
# cadence; the cached result is applied on every poll tick. Also the window
# over which "is this tool burning CPU / writing traces" is judged — long
# enough to catch a short agent run, short enough to attribute it to the
# right hour bucket.
AI_USAGE_PROCESS_SCAN_SECONDS = 15
# How often accumulated (tool, hour) buckets are batched into ONE log_ai_usage
# upload. At fleet scale this is the feature's entire steady-state request
# volume: 1 POST / tracked agent / 5 min.
AI_USAGE_FLUSH_SECONDS = 300
# How often the ACTIVE tracker re-pulls check_ai_usage (feature flag + seat
# check + shift calendar + tool catalog). A failed refresh keeps the last known
# config; an untracked response sends the process dormant.
AI_USAGE_CONFIG_REFRESH_SECONDS = 300
# How often the DORMANT tracker re-checks whether it's tracked. Slow on
# purpose: most employees hold no AI seat, and this is those machines' only
# AI-usage traffic.
AI_USAGE_DORMANT_RECHECK_SECONDS = 300

# Activity sampling interval
ACTIVITY_CHECK_INTERVAL_SECONDS = 1

# Agent version (semver: major.minor.patch).
# Server returns `latest_agent_version` and `min_supported_agent_version` in
# get_config. If AGENT_VERSION < min_supported_agent_version → force-update modal.
AGENT_VERSION = "1.2.5"

# App name (used in registry, services, etc.)
APP_NAME = "TimeTrackAgent"
APP_DISPLAY_NAME = "TimeTrack Agent"

# Break reason options
BREAK_REASONS = [
    "Tea/Coffee Break",
    "Lunch Break",
    "Washroom Break",
    "Meeting",
    "Phone Call",
    "Personal Break",
    "Other",
]

# Watchdog check interval
WATCHDOG_INTERVAL_SECONDS = 5

# Log file path
LOG_DIR = "logs"
