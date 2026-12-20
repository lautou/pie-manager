//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of download.go.

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// --- githubLatestAssetURL ---

func TestGithubLatestAssetURL_ReturnsMatchingAsset(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(githubRelease{Assets: []githubAsset{
			{Name: "other-file.txt", BrowserDownloadURL: "http://example.com/other-file.txt"},
			{Name: "Microsoft.WSL_2.9.4.0_x64_ARM64.msixbundle", BrowserDownloadURL: "http://example.com/wsl.msixbundle"},
		}})
	}))
	defer srv.Close()

	orig := githubAPIBase
	githubAPIBase = srv.URL
	defer func() { githubAPIBase = orig }()

	url, err := githubLatestAssetURL("microsoft/WSL", "_x64_ARM64.msixbundle")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if url != "http://example.com/wsl.msixbundle" {
		t.Errorf("unexpected url: %q", url)
	}
}

func TestGithubLatestAssetURL_HTTPError(t *testing.T) {
	orig := githubAPIBase
	githubAPIBase = "://not-a-valid-url"
	defer func() { githubAPIBase = orig }()

	if _, err := githubLatestAssetURL("microsoft/WSL", ".msixbundle"); err == nil {
		t.Error("expected error for malformed API base URL")
	}
}

func TestGithubLatestAssetURL_NonOKStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	orig := githubAPIBase
	githubAPIBase = srv.URL
	defer func() { githubAPIBase = orig }()

	if _, err := githubLatestAssetURL("microsoft/WSL", ".msixbundle"); err == nil {
		t.Error("expected error for non-200 status")
	}
}

func TestGithubLatestAssetURL_InvalidJSON(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("not json"))
	}))
	defer srv.Close()

	orig := githubAPIBase
	githubAPIBase = srv.URL
	defer func() { githubAPIBase = orig }()

	if _, err := githubLatestAssetURL("microsoft/WSL", ".msixbundle"); err == nil {
		t.Error("expected error for invalid JSON body")
	}
}

func TestGithubLatestAssetURL_NoMatchingAsset(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(githubRelease{Assets: []githubAsset{
			{Name: "readme.md", BrowserDownloadURL: "http://example.com/readme.md"},
		}})
	}))
	defer srv.Close()

	orig := githubAPIBase
	githubAPIBase = srv.URL
	defer func() { githubAPIBase = orig }()

	if _, err := githubLatestAssetURL("microsoft/WSL", ".msixbundle"); err == nil {
		t.Error("expected error when no asset matches the suffix")
	}
}

func TestGithubLatestAssetURL_ServerUnreachable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	srv.Close() // nothing listens on this address any more

	orig := githubAPIBase
	githubAPIBase = srv.URL
	defer func() { githubAPIBase = orig }()

	if _, err := githubLatestAssetURL("containers/podman", ".pkg"); err == nil {
		t.Error("expected an error when the API server is unreachable")
	}
}

// --- downloadFile ---

func TestDownloadFile_Success(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("hello pie-manager"))
	}))
	defer srv.Close()

	dest := filepath.Join(t.TempDir(), "out.bin")
	if err := downloadFile(srv.URL, dest); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("reading downloaded file: %v", err)
	}
	if string(data) != "hello pie-manager" {
		t.Errorf("unexpected content: %q", string(data))
	}
	if _, err := os.Stat(dest + ".part"); !os.IsNotExist(err) {
		t.Error("expected .part temp file to be renamed away")
	}
}

func TestDownloadFile_HTTPError(t *testing.T) {
	dest := filepath.Join(t.TempDir(), "out.bin")
	if err := downloadFile("://not-a-valid-url", dest); err == nil {
		t.Error("expected error for malformed URL")
	}
}

func TestDownloadFile_NonOKStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	dest := filepath.Join(t.TempDir(), "out.bin")
	if err := downloadFile(srv.URL, dest); err == nil {
		t.Error("expected error for non-200 status")
	}
}

func TestDownloadFile_CreateError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("x"))
	}))
	defer srv.Close()

	dest := filepath.Join(t.TempDir(), "nonexistent-subdir", "out.bin")
	if err := downloadFile(srv.URL, dest); err == nil {
		t.Error("expected error when destination directory does not exist")
	}
}

func TestDownloadFile_BodyReadError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Promise more bytes than actually sent so the client detects a
		// truncated body and io.Copy returns an error.
		w.Header().Set("Content-Length", "1000")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("short"))
	}))
	defer srv.Close()

	dest := filepath.Join(t.TempDir(), "out.bin")
	if err := downloadFile(srv.URL, dest); err == nil {
		t.Error("expected error for truncated body")
	}
	if _, err := os.Stat(dest + ".part"); !os.IsNotExist(err) {
		t.Error("expected .part temp file to be cleaned up after write error")
	}
}

func TestDownloadFile_RenameError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("x"))
	}))
	defer srv.Close()

	// dest is itself an existing directory — the final rename over it must fail.
	dest := t.TempDir()
	if err := downloadFile(srv.URL, dest); err == nil {
		t.Error("expected error when dest is an existing directory")
	}
}

func TestDownloadFile_FailsWhenTheServerNeverAnswers(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release // never sends headers until the test is over
	}))
	defer srv.Close()
	defer close(release)

	orig := vendorHTTPClient
	vendorHTTPClient = newVendorHTTPClient(50 * time.Millisecond)
	defer func() { vendorHTTPClient = orig }()

	if err := downloadFile(srv.URL, filepath.Join(t.TempDir(), "out.bin")); err == nil {
		t.Error("expected a timeout error when the server never answers")
	}
}
