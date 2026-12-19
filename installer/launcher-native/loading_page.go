// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"fmt"
	"html"
	"strings"
)

// hintAfterSeconds is how long a step runs before the loading screen explains that a slow step
// is expected, not a frozen app.
const hintAfterSeconds = 20

// loadingHTMLTpl is the WebView2 page shown while startupSequence runs. startupProgress drives
// it through window.pieProgress:
//   - step(index, total, label, startedAtMs): the current step, its position and when it began;
//     the page runs the timer itself, so it keeps counting while Go is blocked in a slow step;
//   - detail(text): a line under the step (files copied, a process's last log line).
//
// The Linux window (installer/assets/wrapper.py) carries a copy of this page with the same
// pieProgress API, fed from a status file instead: keep the two in step.
const loadingHTMLTpl = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    height: 100vh; background: #1a1a2e; color: #e0e0e0;
  }
  h2 { font-size: 2rem; font-weight: 300; letter-spacing: 2px; margin-bottom: 8px; }
  .version { font-size: 0.8rem; color: #888; margin-bottom: 40px; }
  #status { font-size: 0.95rem; color: #ccc; margin-bottom: 12px; }
  .track { position: relative; width: 360px; height: 6px; background: #333; border-radius: 3px; overflow: hidden; }
  #fill { height: 100%; width: 0; background: #4a9eff; border-radius: 3px; transition: width 0.4s ease; }
  .shimmer {
    position: absolute; top: 0; left: 0; height: 100%; width: 30%;
    background: linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent);
    animation: shimmer 1.6s ease-in-out infinite;
  }
  @keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(340%); } }
  .meta { display: flex; justify-content: space-between; width: 360px; margin-top: 8px; font-size: 0.8rem; color: #888; }
  #detail {
    width: 520px; min-height: 1.2em; margin-top: 16px; text-align: center;
    font-family: Consolas, monospace; font-size: 0.75rem; color: #777;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  #hint { visibility: hidden; font-size: 0.85rem; color: #c9a227; margin-top: 20px; max-width: 460px; text-align: center; }
  .firewall-hint { font-size: 0.75rem; color: #666; margin-top: 32px; max-width: 420px; text-align: center; }
</style>
</head>
<body>
  <h2>PIE Manager</h2>
  <div class="version">{{VERSION}}</div>
  <p id="status">Starting services, please wait…</p>
  <div class="track"><div id="fill"></div><div class="shimmer"></div></div>
  <div class="meta"><span id="counter"></span><span id="elapsed"></span></div>
  <div id="detail"></div>
  <p id="hint">This step can take a few minutes on the first launch or after an update, while Windows scans the new files. PIE Manager is still working.</p>
  <p class="firewall-hint">Windows may show a firewall alert on first launch — this is expected, the app only ever communicates locally (127.0.0.1) regardless of your answer.</p>
<script>
window.pieProgress = (function () {
  var byId = function (id) { return document.getElementById(id); };
  var index = 0, startedAt = Date.now();
  function tick() {
    var seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    byId('elapsed').textContent = index ? seconds + ' s' : '';
    byId('hint').style.visibility = index && seconds >= {{HINT_AFTER}} ? 'visible' : 'hidden';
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
</body>
</html>`

// loadingPage renders the loading screen for this app version.
func loadingPage(version string) string {
	return strings.NewReplacer(
		"{{VERSION}}", html.EscapeString(version),
		"{{HINT_AFTER}}", fmt.Sprint(hintAfterSeconds),
	).Replace(loadingHTMLTpl)
}
