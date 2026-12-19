// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadingPage_SubstitutesEveryPlaceholder(t *testing.T) {
	page := loadingPage("1.10.2")

	if strings.Contains(page, "{{") {
		t.Error("expected every {{placeholder}} to be substituted")
	}
	if !strings.Contains(page, `<div class="version">1.10.2</div>`) {
		t.Error("expected the version on the page")
	}
	if !strings.Contains(page, "seconds >= 20") {
		t.Error("expected the hint threshold on the page")
	}
}

// startupProgress calls window.pieProgress.step and .detail: the page must define both.
func TestLoadingPage_DefinesTheProgressAPI(t *testing.T) {
	page := loadingPage("dev")
	for _, want := range []string{"window.pieProgress =", "step: function (i, total, label, startedAtMs)", "detail: function (text)"} {
		if !strings.Contains(page, want) {
			t.Errorf("expected the page to contain %q", want)
		}
	}
}

func TestLoadingPage_EscapesTheVersion(t *testing.T) {
	if page := loadingPage("<b>"); !strings.Contains(page, "&lt;b&gt;") {
		t.Error("expected the version to be HTML-escaped")
	}
}

// The Linux window (installer/assets/wrapper.py) carries a copy of the loading screen's script:
// both must define the same pieProgress behaviour.
func TestLoadingScriptMatchesTheLinuxWindow(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "assets", "wrapper.py"))
	if err != nil {
		t.Skipf("installer assets not available: %v", err)
	}
	ours := strings.ReplaceAll(pageScript(t, loadingHTMLTpl), "{{HINT_AFTER}}", "HINT")
	theirs := strings.ReplaceAll(pageScript(t, string(src)), "__HINT_AFTER__", "HINT")
	if ours != theirs {
		t.Error("the loading screen's script differs from installer/assets/wrapper.py's")
	}
}

func pageScript(t *testing.T, page string) string {
	t.Helper()
	start := strings.Index(page, "<script>")
	end := strings.Index(page, "</script>")
	if start < 0 || end < start {
		t.Fatal("no <script> block found")
	}
	return page[start:end]
}
