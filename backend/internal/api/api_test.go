package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/auth"
	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/domain"
)

// All names, emails, accounts and keys below are fictional.
const (
	ssoSecret = "fictional-erp-sso-secret-for-tests-0001"
	origin    = "http://example.com" // httptest's default host
	pdf       = "JVBERi0xLjQKJcfsj6IKZmljdGlvbmFs"
)

type fixture struct {
	t         *testing.T
	srv       *Server
	store     *memStore
	env       map[string]string
	now       time.Time
	microsoft *fakeMicrosoft
}

// fakeMicrosoft stands in for Microsoft Entra ID: signing in with code "<account>" returns
// accounts[account], once the callback presents the nonce and PKCE verifier of a sign-in
// that was started.
type fakeMicrosoft struct {
	pending  map[string][2]string // state -> nonce, verifier
	accounts map[string]auth.MicrosoftIdentity
	down     bool // Microsoft cannot be reached
}

func (m *fakeMicrosoft) AuthURL(_ context.Context, state, nonce, verifier string) (string, error) {
	if m.down {
		return "", fmt.Errorf("fictional outage")
	}
	m.pending[state] = [2]string{nonce, verifier}
	return "https://login.example.test/authorize?state=" + state, nil
}

func (m *fakeMicrosoft) Identify(_ context.Context, code, verifier, nonce string) (auth.MicrosoftIdentity, error) {
	for state, p := range m.pending {
		if p == [2]string{nonce, verifier} {
			delete(m.pending, state)
			if code == "expired-secret" {
				return auth.MicrosoftIdentity{}, fmt.Errorf("%w: fictional invalid_client", auth.ErrMicrosoftUnavailable)
			}
			if id, ok := m.accounts[code]; ok {
				return id, nil
			}
		}
	}
	return auth.MicrosoftIdentity{}, fmt.Errorf("fictional Microsoft: invalid sign-in")
}

func newFixture(t *testing.T) *fixture {
	f := &fixture{t: t, now: time.Date(2026, 11, 15, 8, 0, 0, 0, time.UTC),
		env: map[string]string{"ERP_SSO_SECRET": ssoSecret},
		microsoft: &fakeMicrosoft{pending: map[string][2]string{}, accounts: map[string]auth.MicrosoftIdentity{
			"admin":   {ObjectID: "oid-admin", Email: "admin@example.test", Username: "admin@example.test", Name: "Administrator"},
			"finance": {ObjectID: "oid-finance", Username: "Finance@Example.test"},
			"other":   {ObjectID: "oid-other", Username: "other@example.test"},
		}}}
	s := domain.EmptyState()
	s.Users = append(s.Users, &domain.User{
		ID: domain.Ptr("initial-admin"), Name: domain.Ptr("Administrator"), Username: domain.Ptr("fictional.admin"),
		Email: domain.Ptr("admin@example.test"), Role: domain.Ptr("Admin"), Companies: []string{},
		GroupAccess: domain.Ptr(true), Active: domain.Ptr(true), Extra: domain.Extra{"team": ""},
	})
	var err error
	rules := &domain.Rules{NewID: domain.RandomID, Clock: func() int64 { return f.now.UnixMilli() }}
	f.store = newMemStore(rules, func() time.Time { return f.now }, s)
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	os.MkdirAll(filepath.Join(dir, "fonts"), 0o755)
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><title>Portal</title>"), 0o644)
	os.WriteFile(filepath.Join(dir, "assets", "index-abc123.js"), []byte("console.log(1)"), 0o644)
	os.WriteFile(filepath.Join(dir, "fonts", "Inter.woff2"), []byte("font"), 0o644)
	os.WriteFile(filepath.Join(dir, "icon.svg"), []byte("<svg/>"), 0o644)
	f.srv, err = NewServer(Config{
		Store: f.store, Rules: rules, Getenv: func(k string) string { return f.env[k] },
		Now: func() time.Time { return f.now }, Log: log.New(io.Discard, "", 0), Microsoft: f.microsoft,
	}, dir)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *fixture) request(method, target, body string, header map[string]string) *httptest.ResponseRecorder {
	var r io.Reader
	if body != "" {
		r = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, target, r)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	f.srv.ServeHTTP(rec, req)
	return rec
}

func (f *fixture) post(action, body, cookie string) *httptest.ResponseRecorder {
	h := map[string]string{"Origin": origin}
	if cookie != "" {
		h["Cookie"] = "portal_session=" + cookie
	}
	return f.request("POST", "/api/index?action="+action, body, h)
}

func (f *fixture) get(action, cookie string) *httptest.ResponseRecorder {
	h := map[string]string{}
	if cookie != "" {
		h["Cookie"] = "theme=dark; portal_session=" + cookie
	}
	return f.request("GET", "/api/index?action="+action, "", h)
}

func body(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("response %d is not a JSON object: %q", rec.Code, rec.Body.String())
	}
	return v
}

func expect(t *testing.T, rec *httptest.ResponseRecorder, status int, error string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status %d, want %d: %s", rec.Code, status, rec.Body.String())
	}
	if error != "" {
		if got := body(t, rec)["error"]; got != error {
			t.Fatalf("error %q, want %q", got, error)
		}
	}
}

var cookiePattern = regexp.MustCompile(`^portal_session=([a-f0-9]{64}); HttpOnly; SameSite=Strict; Path=/$`)

// microsoftSignIn starts a Microsoft sign-in and returns from Microsoft with code. It
// returns the callback's response.
func (f *fixture) microsoftSignIn(code string) *httptest.ResponseRecorder {
	t := f.t
	t.Helper()
	start := f.request("GET", "/api/auth/microsoft", "", nil)
	if start.Code != 303 {
		t.Fatalf("start: %d %s", start.Code, start.Body.String())
	}
	to, err := url.Parse(start.Header().Get("Location"))
	if err != nil || to.Host != "login.example.test" {
		t.Fatalf("start location %q", start.Header().Get("Location"))
	}
	pending := strings.SplitN(start.Header().Get("Set-Cookie"), ";", 2)[0]
	return f.request("GET", "/api/auth/microsoft/callback?code="+code+"&state="+to.Query().Get("state"), "", map[string]string{"Cookie": pending})
}

// sessionFrom returns the session cookie set by rec, or "".
func sessionFrom(rec *httptest.ResponseRecorder) string {
	for _, c := range rec.Header().Values("Set-Cookie") {
		if m := cookiePattern.FindStringSubmatch(c); m != nil {
			return m[1]
		}
	}
	return ""
}

// signIn signs in with Microsoft as the account for code.
func (f *fixture) signIn(code string) string {
	f.t.Helper()
	rec := f.microsoftSignIn(code)
	cookie := sessionFrom(rec)
	if rec.Code != 303 || rec.Header().Get("Location") != "/" || cookie == "" {
		f.t.Fatalf("sign-in %s: %d %q %v", code, rec.Code, rec.Header().Get("Location"), rec.Header().Values("Set-Cookie"))
	}
	return cookie
}

// config answers only the container's own health check (loopback, not proxied).
func configRequest(srv http.Handler, method string, remote string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api/index?action=config", nil)
	req.RemoteAddr = remote
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func TestConfigOnlyFromSameMachine(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct {
		remote string
		header map[string]string
	}{
		"other address":       {"192.0.2.1:1234", nil},
		"Docker gateway":      {"172.18.0.1:40000", nil},
		"Cloudflare Tunnel":   {"127.0.0.1:40000", map[string]string{"Cf-Connecting-Ip": "198.51.100.7", "Cf-Ray": "8f00-LHR"}},
		"Cf-Ray only":         {"127.0.0.1:40000", map[string]string{"Cf-Ray": "8f00-LHR"}},
		"forwarded":           {"[::1]:40000", map[string]string{"X-Forwarded-For": "198.51.100.7"}},
		"standard forwarding": {"127.0.0.1:40000", map[string]string{"Forwarded": "for=198.51.100.7"}},
		"unparsable address":  {"not an address", nil},
	} {
		if rec := configRequest(f.srv, "GET", c.remote, c.header); rec.Code != 404 || rec.Body.String() != `{"error":"Not found"}` {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body.String())
		}
	}
	for _, remote := range []string{"127.0.0.1:40000", "[::1]:40000"} {
		if rec := configRequest(f.srv, "GET", remote, nil); rec.Code != 200 {
			t.Errorf("%s: %d %s", remote, rec.Code, rec.Body.String())
		}
	}
}

func TestConfigAndHeaders(t *testing.T) {
	f := newFixture(t)
	rec := configRequest(f.srv, "GET", "127.0.0.1:40000", nil)
	if rec.Code != 200 || rec.Body.String() != `{"configured":true,"demo":false,"microsoft":true}` {
		t.Fatalf("config: %d %s", rec.Code, rec.Body.String())
	}
	want := map[string]string{
		"Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff",
		"X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
		"Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
	}
	for k, v := range want {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("%s: %q, want %q", k, got, v)
		}
	}
	if rec := configRequest(f.srv, "POST", "127.0.0.1:40000", nil); rec.Code != 200 {
		t.Fatalf("config by POST: %d %s", rec.Code, rec.Body.String())
	}
}

func TestNotConfigured(t *testing.T) {
	srv, _ := NewServer(Config{Store: &unconfigured{}, Rules: domain.NewRules(), Getenv: func(string) string { return "" }}, t.TempDir())
	for action, want := range map[string]string{
		"config": `{"configured":false,"demo":true,"microsoft":false}`,
		"state":  `{"error":"Database not connected. Use the labelled demo for testing."}`,
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/index?action="+action, nil)
		req.RemoteAddr = "127.0.0.1:40000"
		srv.ServeHTTP(rec, req)
		if rec.Body.String() != want {
			t.Fatalf("%s: %d %s", action, rec.Code, rec.Body.String())
		}
	}
}

type unconfigured struct{ memStore }

func (*unconfigured) Configured() bool { return false }

func TestMethodsOriginAndBody(t *testing.T) {
	f := newFixture(t)
	expect(t, f.request("PUT", "/api/index?action=state", "", nil), 405, "Method not allowed")
	expect(t, f.request("GET", "/api/index?action=command", "", nil), 405, "POST required")
	expect(t, f.request("POST", "/api/index?action=logout", "{}", nil), 403, "Same-origin request required")
	expect(t, f.request("POST", "/api/index?action=logout", "{}", map[string]string{"Origin": "https://attacker.test"}), 403, "Same-origin request required")
	expect(t, f.request("POST", "/api/index?action=logout", "{}", map[string]string{"Origin": "null"}), 400, "Invalid URL")
	expect(t, f.request("POST", "/api/index?action=logout", "{}", map[string]string{"Origin": "http://EXAMPLE.com:80"}), 401, "Sign in required")
	// The retired password sign-in endpoints are gone.
	for _, action := range []string{"login", "verify", "reset-start", "reset-finish"} {
		expect(t, f.request("POST", "/api/index?action="+action, "{}", map[string]string{"Origin": origin}), 401, "Sign in required")
	}
	rec := f.request("POST", "/api/index?action=logout", "{bad", map[string]string{"Origin": origin})
	if rec.Code != 400 || rec.Body.String() != `{"error":"Invalid request body"}` || rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("invalid JSON: %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}
	rec = f.request("POST", "/api/index?action=command", strings.Repeat(" ", MaxBody+1), map[string]string{"Origin": origin})
	if rec.Code != 413 || rec.Body.String() != "Upload too large" || rec.Header().Get("Content-Type") != "" {
		t.Fatalf("large body: %d %q %q", rec.Code, rec.Body.String(), rec.Header().Get("Content-Type"))
	}
	// Exactly the limit is accepted (white space around an empty object).
	expect(t, f.request("POST", "/api/index?action=state", "{}"+strings.Repeat(" ", MaxBody-2), map[string]string{"Origin": origin}), 401, "Sign in required")
	expect(t, f.get("state", ""), 401, "Sign in required")
	expect(t, f.get("state", strings.Repeat("a", 64)), 401, "Sign in required")
}

func TestSignInStateCommandsFilesAndLogout(t *testing.T) {
	f := newFixture(t)
	cookie := f.signIn("admin")
	rec := f.get("state", cookie)
	expect(t, rec, 200, "")
	signedIn := body(t, rec)
	if signedIn["user"].(map[string]any)["team"] != "" || signedIn["state"].(map[string]any)["counters"] != nil {
		t.Fatalf("state response: %v", signedIn["user"])
	}
	if strings.Contains(rec.Body.String(), "microsoftId") || strings.Contains(rec.Body.String(), "oid-admin") {
		t.Fatal("the linked Microsoft account must not be sent to the browser")
	}
	expect(t, f.get("state", cookie), 200, "")
	expect(t, f.post("unknown", "{}", cookie), 400, "Unknown endpoint")
	commands := []string{
		`{"type":"master.save","data":{"kind":"companies","record":{"name":"Fictional Resort","code":"fr"}}}`,
		`{"type":"master.save","data":{"kind":"suppliers","record":{"name":"Fictional Supplies","email":"supplies@example.test"}}}`,
	}
	for _, c := range commands {
		expect(t, f.post("command", c, cookie), 200, "")
	}
	s := f.store.load()
	company := *s.Companies[0].ID
	expect(t, f.post("command", `{"type":"master.save","data":{"kind":"projects","record":{"name":"Fictional Villas","code":"FV","companyId":"`+company+`"}}}`, cookie), 200, "")
	project := *f.store.load().Projects[0].ID
	expect(t, f.post("command", `{"type":"master.save","data":{"kind":"budgets","record":{"name":"Fictional budget","companyId":"`+company+`","projectId":"`+project+`","currency":"USD","categories":[{"id":"cat-1","name":"Civil","amount":1000}]}}}`, cookie), 200, "")
	expect(t, f.post("command", `{"type":"master.save","data":{"kind":"companies","record":{"name":"Other","code":"x"}}}`, cookie), 400, "Short code must contain 2–12 letters or digits")
	s = f.store.load()
	order := `{"type":"order.create","data":{"companyId":"` + company + `","projectId":"` + project + `","budgetId":"` + *s.Budgets[0].ID +
		`","supplierId":"` + *s.Suppliers[0].ID + `","currency":"USD","total":"400","po":"PO-1","description":"Fictional works","allocations":[{"categoryId":"cat-1","amount":400}],` +
		`"files":[{"name":"quote.pdf","type":"application/pdf","data":"` + pdf + `","size":24}]}}`
	rec = f.post("command", order, cookie)
	expect(t, rec, 200, "")
	if strings.Contains(rec.Body.String(), pdf) || !strings.Contains(rec.Body.String(), `"size":24`) {
		t.Fatal("state responses must leave out PDF contents and keep other file members")
	}
	orderID := *f.store.load().Orders[0].ID
	expect(t, f.get("file&kind=order&id="+orderID, cookie), 400, "Open this record again to obtain a lock")
	expect(t, f.post("command", `{"type":"lock","id":"`+orderID+`"}`, cookie), 200, "")
	rec = f.get("file&kind=order&id="+orderID+"&index=", cookie)
	expect(t, rec, 200, "")
	if rec.Body.String() != `{"file":{"name":"quote.pdf","type":"application/pdf","data":"`+pdf+`","size":24}}` {
		t.Fatalf("file: %s", rec.Body.String())
	}
	expect(t, f.get("file&kind=order&id="+orderID+"&index=1", cookie), 400, "File not available")
	expect(t, f.get("file&kind=secret&id="+orderID, cookie), 400, "Invalid document type")

	// Users: Admin only. A user signs in with the Microsoft account of their email; there
	// are no passwords.
	user := `{"id":"fictional-finance","name":"Fictional Finance","username":"finance","email":"Finance@Example.test","role":"Finance","groupAccess":true}`
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+user+`}}`, cookie), 200, "")
	finance := f.store.load().Users[1]
	if *finance.Email != "finance@example.test" || finance.PasswordHash != nil {
		t.Fatalf("saved user: %s", domain.Marshal(finance))
	}
	financeCookie := f.signIn("finance")
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+user+`}}`, financeCookie), 400, "Admin required")
	// Other Admin changes, such as the name, username or company access, keep the user signed
	// in and apply at once; a new email or deactivation ends the user's sessions.
	renamed := strings.Replace(user, "Fictional Finance", "Fictional Finance Officer", 1)
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+renamed+`}}`, cookie), 200, "")
	expect(t, f.get("state", financeCookie), 200, "")
	if got := body(t, f.get("state", financeCookie))["user"].(map[string]any)["name"]; got != "Fictional Finance Officer" {
		t.Fatalf("renamed user: %v", got)
	}
	renamed = strings.Replace(renamed, `"username":"finance"`, `"username":"finance.officer"`, 1)
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+renamed+`}}`, cookie), 200, "")
	expect(t, f.get("state", financeCookie), 200, "")
	// A new email unlinks the Microsoft account: the account of the new email is linked at
	// its first sign-in, and the old one no longer gets in.
	moved := strings.Replace(renamed, "Finance@Example.test", "other@example.test", 1)
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+moved+`}}`, cookie), 200, "")
	expect(t, f.get("state", financeCookie), 401, "Sign in required")
	if _, linked := f.store.load().Users[1].Extra["microsoftId"]; linked {
		t.Fatal("a new email must unlink the Microsoft account")
	}
	if rec := f.microsoftSignIn("finance"); rec.Header().Get("Location") != "/?signin=not-registered" {
		t.Fatalf("old account after an email change: %q", rec.Header().Get("Location"))
	}
	financeCookie = f.signIn("other")
	expect(t, f.post("command", `{"type":"user.save","data":{"record":`+strings.Replace(moved, `"groupAccess":true`, `"groupAccess":true,"active":false`, 1)+`}}`, cookie), 200, "")
	expect(t, f.get("state", financeCookie), 401, "Sign in required")
	if rec := f.microsoftSignIn("other"); rec.Header().Get("Location") != "/?signin=not-registered" {
		t.Fatalf("deactivated user: %q", rec.Header().Get("Location"))
	}

	// Signing out ends this browser's session only: the same user elsewhere stays signed in.
	elsewhere := f.signIn("admin")

	rec = f.post("logout", "{}", cookie)
	expect(t, rec, 200, "")
	if rec.Body.String() != `{"ok":true}` || rec.Header().Get("Set-Cookie") != "portal_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" {
		t.Fatalf("logout: %s %q", rec.Body.String(), rec.Header().Get("Set-Cookie"))
	}
	expect(t, f.get("state", cookie), 401, "Sign in required")
	expect(t, f.get("state", elsewhere), 200, "")

	f.env["NODE_ENV"] = "production"
	rec = f.microsoftSignIn("admin")
	if got := rec.Header().Values("Set-Cookie"); len(got) != 2 || !strings.HasSuffix(got[0], "; Max-Age=0; Secure") || !strings.HasSuffix(got[1], "; Path=/; Secure") {
		t.Fatalf("production cookies: %q", got)
	}
}

func TestThrottle(t *testing.T) {
	f := newFixture(t)
	for i := 0; i < 15; i++ {
		f.request("GET", "/api/index?action=sso&token=x", "", nil)
	}
	expect(t, f.request("GET", ssoLink("admin@example.test", "fictional-jti-1", f.now), "", nil), 400, "Too many attempts. Try again in 15 minutes.")
	// Counted per action and per visitor address (Cloudflare's header first).
	h := map[string]string{"CF-Connecting-IP": "203.0.113.7"}
	if rec := f.request("GET", ssoLink("admin@example.test", "fictional-jti-2", f.now), "", h); rec.Header().Get("Location") != "/" {
		t.Fatalf("other address: %q", rec.Header().Get("Location"))
	}
	if f.store.attempts["sso:203.0.113.7"] != 1 || f.store.attempts["sso:192.0.2.1"] != 16 {
		t.Fatalf("throttle keys: %v", f.store.attempts)
	}
}

// Microsoft sign-in admits only active users an Admin added, by the email of their Microsoft
// account, and links that account at the first sign-in.
func TestMicrosoftSignIn(t *testing.T) {
	f := newFixture(t)
	start := f.request("GET", "/api/auth/microsoft", "", nil)
	pending := start.Header().Get("Set-Cookie")
	if start.Code != 303 || start.Header().Get("Cache-Control") != "no-store" ||
		!regexp.MustCompile(`^portal_signin=[a-f0-9]{64}\.[a-f0-9]{64}\.[a-f0-9]{64}; HttpOnly; SameSite=Lax; Path=/api/auth/microsoft; Max-Age=600$`).MatchString(pending) {
		t.Fatalf("start: %d %q", start.Code, pending)
	}
	parts := strings.Split(strings.TrimPrefix(strings.SplitN(pending, ";", 2)[0], "portal_signin="), ".")
	to, _ := url.Parse(start.Header().Get("Location"))
	if to.Query().Get("state") != parts[0] || f.microsoft.pending[parts[0]] != [2]string{parts[1], parts[2]} {
		t.Fatal("the state, nonce and verifier must be those in the cookie")
	}
	expect(t, f.request("POST", "/api/auth/microsoft", "", nil), 405, "Method not allowed")

	// Refused: no pending sign-in in this browser, another state, a cancelled sign-in, or a
	// code Microsoft does not accept. The pending sign-in is cleared each time.
	callback := "/api/auth/microsoft/callback?code=admin&state=" + parts[0]
	cookie := map[string]string{"Cookie": strings.SplitN(pending, ";", 2)[0]}
	for name, c := range map[string]struct {
		target string
		header map[string]string
	}{
		"no cookie":   {callback, nil},
		"other state": {"/api/auth/microsoft/callback?code=admin&state=" + strings.Repeat("0", 64), cookie},
		"cancelled":   {callback + "&error=access_denied", cookie},
		"no code":     {"/api/auth/microsoft/callback?state=" + parts[0], cookie},
		"bad cookie":  {callback, map[string]string{"Cookie": "portal_signin=" + parts[0]}},
	} {
		rec := f.request("GET", c.target, "", c.header)
		if rec.Code != 303 || rec.Header().Get("Location") != "/?signin=failed" || sessionFrom(rec) != "" ||
			rec.Header().Get("Set-Cookie") != "portal_signin=; HttpOnly; SameSite=Lax; Path=/api/auth/microsoft; Max-Age=0" {
			t.Errorf("%s: %d %q %v", name, rec.Code, rec.Header().Get("Location"), rec.Header().Values("Set-Cookie"))
		}
	}
	if rec := f.microsoftSignIn("unknown"); rec.Header().Get("Location") != "/?signin=failed" {
		t.Fatalf("code Microsoft refuses: %q", rec.Header().Get("Location"))
	}
	// An account of the tenant without a portal user.
	f.microsoft.accounts["stranger"] = auth.MicrosoftIdentity{ObjectID: "oid-stranger", Username: "stranger@example.test"}
	if rec := f.microsoftSignIn("stranger"); rec.Header().Get("Location") != "/?signin=not-registered" || sessionFrom(rec) != "" {
		t.Fatalf("stranger: %q", rec.Header().Get("Location"))
	}

	// The Admin, matched by email: the account is linked, the sign-in audited, and details of
	// the retired password sign-in removed.
	s := f.store.load()
	s.Users[0].PasswordHash, s.Users[0].TOTPSecret = domain.Ptr("legacy"), domain.Ptr("legacy")
	f.store.save(s)
	admin := f.signIn("admin")
	expect(t, f.get("state", admin), 200, "")
	s = f.store.load()
	last := s.Audit[len(s.Audit)-1]
	if s.Users[0].Extra["microsoftId"] != "oid-admin" || s.Users[0].PasswordHash != nil || s.Users[0].TOTPSecret != nil ||
		*last.Action != "Signed in with Microsoft" || *last.Detail != "Microsoft account admin@example.test" || *last.Entity != "initial-admin" {
		t.Fatalf("after sign-in: %s %s", domain.Marshal(s.Users[0]), domain.Marshal(last))
	}
	// A linked account is recognised by its id, even after its user name changes; another
	// account with the same email is not admitted.
	f.microsoft.accounts["admin"] = auth.MicrosoftIdentity{ObjectID: "oid-admin", Username: "renamed@example.test"}
	f.signIn("admin")
	f.microsoft.accounts["impostor"] = auth.MicrosoftIdentity{ObjectID: "oid-impostor", Username: "admin@example.test"}
	if rec := f.microsoftSignIn("impostor"); rec.Header().Get("Location") != "/?signin=not-registered" {
		t.Fatalf("another account with the linked user's email: %q", rec.Header().Get("Location"))
	}

	// Unavailable when Microsoft rejects the app (an expired client secret), cannot be reached,
	// or sign-in is not configured.
	if rec := f.microsoftSignIn("expired-secret"); rec.Header().Get("Location") != "/?signin=unavailable" {
		t.Fatalf("rejected app: %q", rec.Header().Get("Location"))
	}
	f.microsoft.down = true
	if rec := f.request("GET", "/api/auth/microsoft", "", nil); rec.Code != 303 || rec.Header().Get("Location") != "/?signin=unavailable" {
		t.Fatalf("outage: %d %q", rec.Code, rec.Header().Get("Location"))
	}
	srv, _ := NewServer(Config{Store: f.store, Rules: domain.NewRules(), Getenv: func(string) string { return "" }}, t.TempDir())
	for _, path := range []string{"/api/auth/microsoft", callback} {
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != 303 || rec.Header().Get("Location") != "/?signin=unavailable" {
			t.Fatalf("%s without configuration: %d %q", path, rec.Code, rec.Header().Get("Location"))
		}
	}
}

func ssoLink(email, jti string, now time.Time) string {
	claims, _ := json.Marshal(map[string]any{"aud": "project-monitoring", "email": email, "iat": now.Unix(), "exp": now.Unix() + 60, "jti": jti})
	p := base64.RawURLEncoding.EncodeToString(claims)
	mac := hmac.New(sha256.New, []byte(ssoSecret))
	mac.Write([]byte(p))
	return "/api/index?action=sso&token=" + p + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func TestERPSingleSignOn(t *testing.T) {
	f := newFixture(t)
	link := ssoLink("Admin@Example.test", "fictional-jti-1", f.now)
	rec := f.request("GET", link, "", nil)
	if rec.Code != 303 || rec.Header().Get("Location") != "/" || rec.Body.Len() != 0 {
		t.Fatalf("sso: %d %q %q", rec.Code, rec.Header().Get("Location"), rec.Body.String())
	}
	cookie := cookiePattern.FindStringSubmatch(rec.Header().Get("Set-Cookie"))
	if cookie == nil {
		t.Fatalf("sso cookie %q", rec.Header().Get("Set-Cookie"))
	}
	expect(t, f.get("state", cookie[1]), 200, "")
	last := f.store.load().Audit[0]
	if len(*last.ID) != 64 || *last.Action != "Signed in via ERP" || *last.Entity != "initial-admin" ||
		*last.Detail != "ERP single sign-on" || last.CompanyID != nil {
		t.Fatalf("audit: %s", domain.Marshal(last))
	}
	for name, l := range map[string]string{
		"reused link":   link,
		"unknown email": ssoLink("nobody@example.test", "fictional-jti-2", f.now),
		"expired":       ssoLink("admin@example.test", "fictional-jti-3", f.now.Add(-2*time.Minute)),
		"no token":      "/api/index?action=sso",
	} {
		rec := f.request("GET", l, "", nil)
		if rec.Code != 303 || rec.Header().Get("Location") != "/?sso=failed" {
			t.Errorf("%s: %d %q", name, rec.Code, rec.Header().Get("Location"))
		}
	}
	delete(f.env, "ERP_SSO_SECRET")
	if rec := f.request("GET", ssoLink("admin@example.test", "fictional-jti-4", f.now), "", nil); rec.Header().Get("Location") != "/?sso=failed" {
		t.Fatal("SSO must be disabled without a secret")
	}
}

func TestStaticFiles(t *testing.T) {
	f := newFixture(t)
	cases := []struct {
		path, status, contentType, cache string
	}{
		{"/", "200", "text/html; charset=utf-8", "no-cache"},
		{"/index.html?v=1", "200", "text/html; charset=utf-8", "no-cache"},
		{"/assets/index-abc123.js", "200", "text/javascript", "public, max-age=31536000, immutable"},
		{"/fonts/Inter.woff2", "200", "font/woff2", "public, max-age=604800"},
		{"/icon.svg", "200", "image/svg+xml", "no-cache"},
		{"/a/../icon.svg", "200", "image/svg+xml", "no-cache"},
		{"/%69con.svg", "200", "image/svg+xml", "no-cache"},
		{"/missing.js", "404", "", ""},
		{"/assets/", "404", "", ""},
		{"/%E0%A4", "404", "", ""},
		{"/..%2f..%2fetc%2fpasswd", "403", "", ""},
		{"/api/index/", "404", "", ""},
	}
	for _, c := range cases {
		rec := f.request("GET", c.path, "", nil)
		if got := strings.TrimSpace(http.StatusText(rec.Code)); rec.Code != map[string]int{"200": 200, "403": 403, "404": 404}[c.status] {
			t.Errorf("%s: %d %s", c.path, rec.Code, got)
			continue
		}
		if rec.Header().Get("Content-Type") != c.contentType || rec.Header().Get("Cache-Control") != c.cache {
			t.Errorf("%s: content type %q cache %q", c.path, rec.Header().Get("Content-Type"), rec.Header().Get("Cache-Control"))
		}
		if rec.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("%s: security headers missing", c.path)
		}
		if c.status == "404" && rec.Body.String() != "Not found" {
			t.Errorf("%s: body %q", c.path, rec.Body.String())
		}
	}
}

func TestCookieAndQueryParsing(t *testing.T) {
	hex := strings.Repeat("ab", 32)
	for header, want := range map[string]string{
		"portal_session=" + hex:                     hex,
		"a=1;  portal_session=" + hex + "; b=2":     hex,
		"xportal_session=" + hex:                    "",
		" portal_session=" + hex:                    "",
		"portal_session=" + hex + "0":               "",
		"portal_session=bad; portal_session=" + hex: hex,
		"portal_session=" + strings.ToUpper(hex):    "",
		"theme=dark; portal_session=" + hex + ";":   hex,
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Header.Set("Cookie", header)
		if got := sessionCookie(r); got != want {
			t.Errorf("Cookie %q: %q, want %q", header, got, want)
		}
	}
	q := parseQuery("action=st%61te&x=a+b&bad=%zz&action=second&empty")
	if q.get("action") != "state" || q.get("x") != "a b" || q.get("bad") != "%zz" || q.get("empty") != "" || q.get("none") != nil {
		t.Fatalf("query: %v", q)
	}
	for o, want := range map[string]string{
		"https://Project.SSRSYS.com": "project.ssrsys.com", "http://localhost:3000": "localhost:3000",
		"https://x.test:443": "x.test", "http://[::1]:3080": "[::1]:3080", "http://x.test:0080": "x.test",
	} {
		if got, err := originHost(o); err != nil || got != want {
			t.Errorf("originHost(%q) = %q, %v", o, got, err)
		}
	}
	for _, o := range []string{"null", "", "http://", "https://exa mple.com"} {
		if _, err := originHost(o); err == nil {
			t.Errorf("originHost(%q) should fail", o)
		}
	}
}

// A session ends after 5 minutes without activity, and never while the user is active:
// each request the user makes restarts the period; the background refresh does not.
func TestSessionEndsOnlyAfterFiveIdleMinutes(t *testing.T) {
	f := newFixture(t)
	cookie := f.signIn("admin")
	background := func() *httptest.ResponseRecorder {
		return f.request("GET", "/api/index?action=state", "", map[string]string{"Cookie": "portal_session=" + cookie, "X-Portal-Background": "1"})
	}
	// Active for 20 minutes: a keep-alive every 4 minutes keeps the session.
	for i := 0; i < 5; i++ {
		f.now = f.now.Add(4 * time.Minute)
		expect(t, f.post("session", "{}", cookie), 200, "")
	}
	// Background refreshes alone do not extend it.
	f.now = f.now.Add(2 * time.Minute)
	expect(t, background(), 200, "")
	f.now = f.now.Add(2*time.Minute + 59*time.Second)
	expect(t, background(), 200, "")
	f.now = f.now.Add(2 * time.Second)
	expect(t, background(), 401, "Sign in required")
	expect(t, f.get("state", cookie), 401, "Sign in required")

	// Signing out after inactivity ends only this browser's session.
	other := f.signIn("admin")
	this := f.signIn("admin")
	rec := f.post("end-session", "{}", this)
	expect(t, rec, 200, "")
	if !strings.Contains(rec.Header().Get("Set-Cookie"), "Max-Age=0") {
		t.Fatalf("end-session cookie: %q", rec.Header().Get("Set-Cookie"))
	}
	expect(t, f.get("state", this), 401, "Sign in required")
	expect(t, f.get("state", other), 200, "")
}
