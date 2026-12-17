// SPDX-License-Identifier: AGPL-3.0-or-later

// Downloads from GitHub releases (vendor packages such as Podman's macOS installer).

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
)

// githubAPIBase is the GitHub API base URL — overridable in tests to point
// at an httptest.Server instead of the real GitHub API.
var githubAPIBase = "https://api.github.com"

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

type githubRelease struct {
	Assets []githubAsset `json:"assets"`
}

// githubLatestAssetURL returns the download URL of the first asset in repo's
// latest GitHub release whose name ends with suffix. Used to resolve
// official vendor-published packages (e.g. Podman's macOS .pkg) without
// hardcoding a version-specific filename that changes on every release.
func githubLatestAssetURL(repo, suffix string) (string, error) {
	url := fmt.Sprintf("%s/repos/%s/releases/latest", githubAPIBase, repo)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", fmt.Errorf("building request for %s: %w", repo, err)
	}
	// GitHub's API rate-limits unauthenticated requests to 60/hour per IP —
	// shared GitHub Actions runner IPs can already be near that limit
	// (confirmed live: a real 403 testing this installer in CI). A real end
	// user's own installer run never has this env var set, so this is a
	// no-op outside CI; inside CI it lifts the limit to 5000/hour.
	if token := os.Getenv("GITHUB_TOKEN"); token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	} else if token := os.Getenv("GH_TOKEN"); token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("fetching latest release for %s: %w", repo, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("unexpected status %d fetching latest release for %s", resp.StatusCode, repo)
	}
	var rel githubRelease
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
		return "", fmt.Errorf("decoding release JSON for %s: %w", repo, err)
	}
	for _, a := range rel.Assets {
		if strings.HasSuffix(a.Name, suffix) {
			return a.BrowserDownloadURL, nil
		}
	}
	return "", fmt.Errorf("no asset ending in %q found in latest release of %s", suffix, repo)
}

// downloadFile streams url to dest. It writes to a temporary "dest.part"
// file first and renames it into place on success, so a failed or
// interrupted download never leaves a corrupt file at dest.
func downloadFile(url, dest string) error {
	resp, err := http.Get(url)
	if err != nil {
		return fmt.Errorf("downloading %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unexpected status %d downloading %s", resp.StatusCode, url)
	}

	tmp := dest + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		return fmt.Errorf("creating %s: %w", tmp, err)
	}
	if _, err := io.Copy(f, resp.Body); err != nil {
		f.Close()
		os.Remove(tmp)
		return fmt.Errorf("writing %s: %w", tmp, err)
	}
	f.Close()
	if err := os.Rename(tmp, dest); err != nil {
		return fmt.Errorf("renaming %s to %s: %w", tmp, dest, err)
	}
	return nil
}
