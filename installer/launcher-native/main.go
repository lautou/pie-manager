//go:build windows

// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"github.com/jchv/go-webview2"
)

var (
	user32                  = syscall.NewLazyDLL("user32.dll")
	procFindWindowW         = user32.NewProc("FindWindowW")
	procShowWindow          = user32.NewProc("ShowWindow")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
)

const windowTitle = "PIE Manager"

// A plain <p> with no white-space handling used to be enough when this only ever showed a
// short one-line message. It now also carries a failed command's full log tail (see
// postgres.go's capturedCommand.run) — a real multi-line Python traceback — so this needs a
// scrollable, monospace, whitespace-preserving container instead, or that content collapses
// into one unreadable run-on line (confirmed live: this exact gap is why issue #82's
// certification failures only ever showed a bare "exit status N" with no way to see why).
const errorHTMLTpl = `<!DOCTYPE html><html><body style="font-family:Segoe UI;margin:0;background:#1a1a2e;color:#e0e0e0;padding:24px;box-sizing:border-box;height:100vh;overflow:hidden;display:flex;flex-direction:column"><h2 style="flex-shrink:0">PIE Manager</h2><pre style="color:#ff6b6b;white-space:pre-wrap;word-break:break-word;overflow-y:auto;font-family:Consolas,monospace;font-size:13px;margin-top:16px">{{MESSAGE}}</pre></body></html>`

// focusExistingWindow brings the existing PIE Manager window to the foreground.
// Returns true if a window was found.
func focusExistingWindow() bool {
	title, _ := syscall.UTF16PtrFromString(windowTitle)
	hwnd, _, _ := procFindWindowW.Call(0, uintptr(unsafe.Pointer(title)))
	if hwnd != 0 {
		const swRestore = 9
		procShowWindow.Call(hwnd, swRestore)
		procSetForegroundWindow.Call(hwnd)
		return true
	}
	return false
}

// evalOnPage runs js in the WebView2 page from any goroutine, without reloading it.
func evalOnPage(w webview2.WebView, js string) {
	w.Dispatch(func() { w.Eval(js) })
}

func showError(w webview2.WebView, message string) {
	// Escaped like the loading screen's version (loading_page.go): this carries a failed command's real log output (see postgres.go's
	// capturedCommand.run), which can contain "<"/">"/"&" (Python type reprs like
	// "<class '...'>" are common in a traceback) that would otherwise corrupt the HTML.
	page := strings.Replace(errorHTMLTpl, "{{MESSAGE}}", html.EscapeString(message), 1)
	w.Dispatch(func() { w.SetHtml(page) })
}

func main() {
	// Single-instance: focus existing window and exit if already running.
	if focusExistingWindow() {
		os.Exit(0)
	}

	home, err := os.UserHomeDir()
	if err != nil {
		// No window has been created yet at this point - nothing meaningful to show the user.
		// This is not expected to ever actually happen on a real Windows machine.
		os.Exit(1)
	}

	exePath, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	pkgRoot := filepath.Dir(exePath)

	// IconId: 1 matches the numeric RT_GROUP_ICON resource ID ("#1") embedded via
	// winres/winres.json.
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug: false,
		WindowOptions: webview2.WindowOptions{
			IconId: 1,
		},
	})
	defer w.Destroy()

	w.SetTitle(windowTitle)
	w.SetSize(1400, 900, webview2.HintNone)
	w.SetHtml(loadingPage(Version))

	// Written by the startup goroutine, read by the main goroutine after it has finished -
	// atomic.Pointer keeps that handoff race-free without a mutex.
	var session atomic.Pointer[nativeSession]
	// Cancelled when the window closes, so a startup still in progress stops between steps and
	// stops whatever it already started (startupSequence); done closes once it has returned.
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})

	go func() {
		defer close(done)
		progress := newStartupProgress(func(js string) { evalOnPage(w, js) }, time.Now, plannedSteps(isFirstRun(home)))
		s, err := startupSequence(ctx, pkgRoot, home, progress)
		if err != nil {
			if ctx.Err() == nil {
				showError(w, fmt.Sprintf("Failed to start PIE Manager: %v", err))
			}
			return
		}
		session.Store(s)

		appURL := fmt.Sprintf("http://127.0.0.1:%d", s.ports.Backend)
		w.Dispatch(func() { w.Navigate(appURL) })
	}()

	w.Run()

	// w.Run() returns when the window is closed by the user - stop the backend and Postgres
	// before this process exits, so nothing is left running in the background (the accepted
	// trade-off from issue #65: no sync while the app window isn't open). A startup still in
	// progress is cancelled and waited for first: it stops what it had started, or, if it
	// finished meanwhile, stores the session shut down here. session.Load() is nil when it
	// failed or was cancelled - shutdown() handles that safely.
	cancel()
	<-done
	session.Load().shutdown()
}
