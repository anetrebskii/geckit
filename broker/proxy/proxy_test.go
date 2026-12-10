package proxy

import (
	"bytes"
	"crypto/tls"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"testing"

	"github.com/awnumar/memguard/core"
)

func TestProxyExitsAfterMemguardPanic(t *testing.T) {
	const child = "GECKIT_TEST_PROXY_PANIC_CHILD"
	if os.Getenv(child) == "1" {
		p := &Proxy{Resolve: func(_, _ string) ([]byte, error) {
			core.Panic(errors.New("simulated protected allocation failure"))
			return nil, nil
		}}
		req := httptest.NewRequest(http.MethodGet, "http://example.com/", nil)
		req.Header.Set("Authorization", "{{secret:key}}")
		p.ServeHTTP(httptest.NewRecorder(), req)
		return
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestProxyExitsAfterMemguardPanic$")
	cmd.Env = append(os.Environ(), child+"=1")
	out, err := cmd.CombinedOutput()
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 1 || !bytes.Contains(out, []byte("stopping to protect secret operations")) {
		t.Fatalf("expected the broker to exit after purging: %v\n%s", err, out)
	}
}

func TestPlaceholderReplacedOnlyForAllowedHost(t *testing.T) {
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "auth="+r.Header.Get("Authorization")+" q="+r.URL.Query().Get("k"))
	}))
	defer upstream.Close()
	p, err := Start(func(name, host string) ([]byte, error) {
		if name == "key" && host == "127.0.0.1" {
			return []byte("real-value-123"), nil
		}
		return nil, errors.New(name + " is not allowed for " + host)
	})
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	p.Upstream = upstream.Client().Transport
	pu, _ := url.Parse(p.URL())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(pu), TLSClientConfig: &tls.Config{RootCAs: p.ca.Pool()}}}

	req, _ := http.NewRequest("GET", upstream.URL+"/?k={{secret:key}}", nil)
	req.Header.Set("Authorization", "Bearer {{secret:key}}")
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if string(b) != "auth=Bearer real-value-123 q=real-value-123" {
		t.Fatalf("%d %s", resp.StatusCode, b)
	}

	req, _ = http.NewRequest("GET", upstream.URL+"/", nil)
	req.Header.Set("Authorization", "Bearer {{secret:other}}")
	resp, err = client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ = io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden || string(b) != "geckit: other is not allowed for 127.0.0.1\n" {
		t.Fatalf("%d %s", resp.StatusCode, b)
	}
}
