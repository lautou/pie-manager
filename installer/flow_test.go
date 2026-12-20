//go:build linux

// SPDX-License-Identifier: AGPL-3.0-or-later

// Tests of flow.go's pure helpers.

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// TestAppReady: HAProxy answers 503 while the backend is down, so only a 200 from the backend's
// own version endpoint counts as ready.
func TestAppReady(t *testing.T) {
	cases := []struct {
		name   string
		path   string
		status int
		want   bool
	}{
		{"backend answers", appHealthPath, http.StatusOK, true},
		{"proxy up, backend down", appHealthPath, http.StatusServiceUnavailable, false},
		{"only the root answers", "/", http.StatusOK, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == c.path {
					w.WriteHeader(c.status)
					return
				}
				w.WriteHeader(http.StatusNotFound)
			}))
			defer srv.Close()
			if got := appReady(srv.Client(), srv.URL); got != c.want {
				t.Errorf("appReady = %v, want %v", got, c.want)
			}
		})
	}
}

func TestAppReady_NothingListening(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	if appReady(&http.Client{Timeout: time.Second}, url) {
		t.Error("expected not ready when nothing listens")
	}
}

func TestNewHealthClient_HasATimeout(t *testing.T) {
	if c := newHealthClient(); c.Timeout <= 0 {
		t.Errorf("expected a client timeout, got %v", c.Timeout)
	}
}
