#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""PIE Manager — native WebKitGTK window (no browser chrome)."""
import gi
import json
import os
import urllib.request

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2

APP_TITLE = "PIE Manager"
APP_ICON = "pie-manager"
DOWNLOAD_DIR = os.path.expanduser("~/Downloads")
INSTALL_DIR = os.path.expanduser("~/.local/share/pie-manager")
DEFAULT_PORT = 14943

STATUS_PATH = os.path.join(INSTALL_DIR, "startup-status.json")
HINT_AFTER_SECONDS = 20

# Same page and window.pieProgress API as the Windows launcher's loading screen
# (installer/launcher-native/loading_page.go): keep the two in step. Fed from the status file
# `pie-manager start` writes (installer/startup_status.go).
LOADING_HTML = """\
<!DOCTYPE html><html><head><meta charset="utf-8">
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  display: flex; flex-direction: column;
  align-items: center; justify-content: center;
  height: 100vh;
  background: #1a2744; color: #fff; font-family: sans-serif;
}
.logo { font-size: 3rem; margin-bottom: 0.5rem; }
h1 { font-size: 1.8rem; font-weight: 600; letter-spacing: 0.04em; }
.sub { color: #8899bb; margin: 0.4rem 0 2.5rem; font-size: 0.95rem; }
#status { color: #c8d4ee; font-size: 0.95rem; margin-bottom: 0.8rem; }
.track {
  position: relative; width: 360px; height: 5px;
  background: #2a3a5c; border-radius: 3px; overflow: hidden;
}
#fill { height: 100%; width: 0; background: #00d4aa; border-radius: 3px; transition: width 0.4s ease; }
.shimmer {
  position: absolute; top: 0; left: 0; height: 100%; width: 30%;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent);
  animation: shimmer 1.6s ease-in-out infinite;
}
@keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(340%); } }
.meta { display: flex; justify-content: space-between; width: 360px; margin-top: 0.5rem; color: #5577aa; font-size: 0.8rem; }
#detail {
  width: 560px; min-height: 1.2em; margin-top: 1rem; text-align: center;
  font-family: monospace; font-size: 0.75rem; color: #5577aa;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
#hint { visibility: hidden; margin-top: 1.2rem; max-width: 460px; text-align: center; color: #e0b84a; font-size: 0.85rem; }
</style>
</head>
<body>
  <div class="logo">🥧</div>
  <h1>PIE Manager</h1>
  <p class="sub">Portfolio Investment &amp; Savings</p>
  <p id="status">Starting services…</p>
  <div class="track"><div id="fill"></div><div class="shimmer"></div></div>
  <div class="meta"><span id="counter"></span><span id="elapsed"></span></div>
  <div id="detail"></div>
  <p id="hint">This step can take a few minutes on the first launch or after an update, while the containers start and the database is updated. PIE Manager is still working.</p>
<script>
window.pieProgress = (function () {
  var byId = function (id) { return document.getElementById(id); };
  var index = 0, startedAt = Date.now();
  function tick() {
    var seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    byId('elapsed').textContent = index ? seconds + ' s' : '';
    byId('hint').style.visibility = index && seconds >= __HINT_AFTER__ ? 'visible' : 'hidden';
  }
  setInterval(tick, 500);
  return {
    step: function (i, total, label, startedAtMs) {
      if (i !== index) { byId('detail').textContent = ''; }
      index = i;
      startedAt = startedAtMs;
      byId('status').textContent = label;
      byId('counter').textContent = 'Step ' + i + ' of ' + total;
      byId('fill').style.width = ((i - 1) / total * 100) + '%';
      tick();
    },
    detail: function (text) { byId('detail').textContent = text; }
  };
})();
</script>
</body></html>""".replace("__HINT_AFTER__", str(HINT_AFTER_SECONDS))


def _read_startup_status():
    """The step `pie-manager start` is on, or None when it isn't starting anything."""
    try:
        with open(STATUS_PATH) as f:
            status = json.load(f)
        return {
            "index": int(status["index"]),
            "total": int(status["total"]),
            "label": str(status["label"]),
            "detail": str(status.get("detail", "")),
            "started_at_ms": int(status["started_at_ms"]),
        }
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _progress_script(status) -> str:
    """The pieProgress calls showing status; json.dumps quotes the strings safely."""
    return (
        "window.pieProgress && (window.pieProgress.step({index}, {total}, {label}, {started}),"
        " {detail} && window.pieProgress.detail({detail}))"
    ).format(
        index=status["index"],
        total=status["total"],
        label=json.dumps(status["label"]),
        started=status["started_at_ms"],
        detail=json.dumps(status["detail"]),
    )


def _read_app_port() -> int:
    env_path = os.path.join(INSTALL_DIR, ".env")
    try:
        with open(env_path) as f:
            for line in f:
                if line.startswith("APP_PORT="):
                    return int(line.split("=", 1)[1].strip())
    except (OSError, ValueError):
        pass
    return DEFAULT_PORT


APP_URL = f"http://localhost:{_read_app_port()}"
VERSION_URL = f"{APP_URL}/api/admin/version"


class PIEWindow(Gtk.Window):
    def __init__(self):
        super().__init__(title=APP_TITLE)
        self.set_default_size(1400, 900)
        self.set_icon_name(APP_ICON)

        settings = WebKit2.Settings()
        settings.set_enable_developer_extras(False)
        settings.set_javascript_can_open_windows_automatically(False)

        self._webview = WebKit2.WebView()
        self._webview.set_settings(settings)
        self._webview.connect("decide-policy", self._on_policy)

        ctx = self._webview.get_context()
        ctx.connect("download-started", self._on_download_started)

        self.add(self._webview)
        self.connect("destroy", Gtk.main_quit)
        self.show_all()

        # Try to connect immediately; show loading screen only if not ready
        if not self._try_navigate_direct():
            self._show_loading()

    def _try_navigate_direct(self) -> bool:
        """Return True and navigate if backend already responds."""
        try:
            req = urllib.request.urlopen(VERSION_URL, timeout=0.5)
            if req.status == 200:
                self._webview.load_uri(APP_URL)
                return True
        except Exception:
            pass
        return False

    def _show_loading(self):
        """Show animated loading screen and start polling the backend."""
        self._webview.load_html(LOADING_HTML, APP_URL)
        GLib.timeout_add(600, self._poll_backend)

    def _poll_backend(self) -> bool:
        """Poll every 600 ms; navigate to app when backend is ready, otherwise show the start's
        current step."""
        try:
            req = urllib.request.urlopen(VERSION_URL, timeout=0.8)
            if req.status == 200:
                GLib.idle_add(self._webview.load_uri, APP_URL)
                return False  # stop polling
        except Exception:
            pass
        status = _read_startup_status()
        if status is not None:
            self._run_script(_progress_script(status))
        return True  # keep polling

    def _run_script(self, script: str):
        """evaluate_javascript where WebKitGTK has it (2.40+); run_javascript, deprecated there,
        on older versions."""
        if hasattr(self._webview, "evaluate_javascript"):
            self._webview.evaluate_javascript(script, -1, None, None, None, None, None)
        else:
            self._webview.run_javascript(script, None, None, None)

    def _on_policy(self, _webview, decision, dtype):
        if dtype == WebKit2.PolicyDecisionType.RESPONSE:
            response = decision.get_response()
            mime = response.get_mime_type()
            if mime and "html" not in mime:
                decision.download()
                return True
        elif dtype == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            allowed = (
                uri.startswith(APP_URL) or
                uri.startswith("about:") or
                uri.startswith("data:")   # loading HTML uses data: internally
            )
            if not allowed:
                decision.ignore()
                return True
        return False

    def _on_download_started(self, _ctx, download):
        os.makedirs(DOWNLOAD_DIR, exist_ok=True)
        download.connect("decide-destination", self._on_decide_destination)
        download.connect("finished", self._on_download_finished)
        download.connect("failed", self._on_download_failed)

    def _on_decide_destination(self, download, suggested_filename):
        dest = os.path.join(DOWNLOAD_DIR, suggested_filename)
        download.set_destination(f"file://{dest}")
        return True

    def _on_download_finished(self, download):
        dest = download.get_destination()
        if dest:
            self._notify(f"Backup saved to {dest.replace('file://', '')}")

    def _on_download_failed(self, download, error):
        self._notify(f"Download failed: {error.message}")

    def _notify(self, message):
        try:
            import subprocess
            subprocess.Popen(["notify-send", "-a", APP_TITLE, APP_TITLE, message])
        except Exception:
            pass


if __name__ == "__main__":
    PIEWindow()
    Gtk.main()
