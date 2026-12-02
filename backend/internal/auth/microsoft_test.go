package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	jose "github.com/go-jose/go-jose/v4"
)

// A fictional Microsoft tenant: OpenID configuration, signing keys and token endpoint.
const (
	testTenant = "11111111-2222-3333-4444-555555555555"
	testClient = "66666666-7777-8888-9999-000000000000"
)

type fakeTenant struct {
	t        *testing.T
	srv      *httptest.Server
	key      *rsa.PrivateKey
	claims   map[string]any // claims of the next ID token
	signWith *rsa.PrivateKey
	verifier string // code_verifier received by the token endpoint
}

func newFakeTenant(t *testing.T) *fakeTenant {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeTenant{t: t, key: key, signWith: key}
	mux := http.NewServeMux()
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{
			"issuer": f.srv.URL, "authorization_endpoint": f.srv.URL + "/authorize", "token_endpoint": f.srv.URL + "/token",
			"jwks_uri": f.srv.URL + "/keys", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("/keys", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &f.key.PublicKey, KeyID: "k1", Algorithm: "RS256", Use: "sig"}}})
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		id, secret := r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
		w.Header().Set("Content-Type", "application/json")
		if id != testClient || secret != "fictional-secret" {
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(`{"error":"invalid_client"}`))
			return
		}
		if r.Form.Get("code") != "fictional-code" || r.Form.Get("grant_type") != "authorization_code" {
			w.WriteHeader(http.StatusBadRequest)
			w.Write([]byte(`{"error":"invalid_grant"}`))
			return
		}
		f.verifier = r.Form.Get("code_verifier")
		json.NewEncoder(w).Encode(map[string]any{"access_token": "fictional", "token_type": "Bearer", "expires_in": 3600, "id_token": f.idToken()})
	})
	now := time.Now().Unix()
	f.claims = map[string]any{
		"iss": f.srv.URL, "aud": testClient, "iat": now, "nbf": now, "exp": now + 3600, "nonce": "fictional-nonce",
		"oid": "fictional-oid", "tid": testTenant, "preferred_username": "Finance@Example.test", "name": "Fictional Finance",
	}
	return f
}

func (f *fakeTenant) idToken() string {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: f.signWith, KeyID: "k1"}},
		(&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		f.t.Fatal(err)
	}
	payload, _ := json.Marshal(f.claims)
	jws, err := signer.Sign(payload)
	if err != nil {
		f.t.Fatal(err)
	}
	token, _ := jws.CompactSerialize()
	return token
}

func (f *fakeTenant) microsoft() *Microsoft {
	return &Microsoft{TenantID: testTenant, ClientID: testClient, ClientSecret: "fictional-secret",
		RedirectURL: "https://portal.example.test/api/auth/microsoft/callback", Issuer: f.srv.URL, Client: f.srv.Client()}
}

func TestMicrosoftAuthURL(t *testing.T) {
	f := newFakeTenant(t)
	raw, err := f.microsoft().AuthURL(context.Background(), "fictional-state", "fictional-nonce", "fictional-verifier-0123456789-0123456789-0123")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(raw)
	q := u.Query()
	sum := sha256.Sum256([]byte("fictional-verifier-0123456789-0123456789-0123"))
	want := map[string]string{
		"client_id": testClient, "response_type": "code", "redirect_uri": "https://portal.example.test/api/auth/microsoft/callback",
		"scope": "openid profile email", "state": "fictional-state", "nonce": "fictional-nonce", "prompt": "select_account",
		"code_challenge": base64.RawURLEncoding.EncodeToString(sum[:]), "code_challenge_method": "S256",
	}
	if u.Scheme+"://"+u.Host+u.Path != f.srv.URL+"/authorize" {
		t.Fatalf("authorize endpoint: %s", raw)
	}
	for k, v := range want {
		if q.Get(k) != v {
			t.Errorf("%s = %q, want %q", k, q.Get(k), v)
		}
	}
}

func TestMicrosoftIdentifyVerifiesTheIDToken(t *testing.T) {
	f := newFakeTenant(t)
	m := f.microsoft()
	ctx := context.Background()
	id, err := m.Identify(ctx, "fictional-code", "fictional-verifier", "fictional-nonce")
	if err != nil {
		t.Fatal(err)
	}
	if id != (MicrosoftIdentity{ObjectID: "fictional-oid", TenantID: testTenant, Username: "Finance@Example.test", Name: "Fictional Finance"}) {
		t.Fatalf("identity: %+v", id)
	}
	if f.verifier != "fictional-verifier" {
		t.Fatalf("PKCE verifier sent: %q", f.verifier)
	}

	good := f.claims
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	for name, change := range map[string]func(){
		"other nonce":      func() { f.claims["nonce"] = "other" },
		"no nonce":         func() { delete(f.claims, "nonce") },
		"other tenant":     func() { f.claims["tid"] = "99999999-2222-3333-4444-555555555555" },
		"no object id":     func() { delete(f.claims, "oid") },
		"other audience":   func() { f.claims["aud"] = "another-app" },
		"other issuer":     func() { f.claims["iss"] = "https://login.example.test/other/v2.0" },
		"expired":          func() { f.claims["exp"] = time.Now().Add(-time.Hour).Unix() },
		"signed elsewhere": func() { f.signWith = other },
	} {
		f.claims = map[string]any{}
		for k, v := range good {
			f.claims[k] = v
		}
		f.signWith = f.key
		change()
		if _, err := m.Identify(ctx, "fictional-code", "fictional-verifier", "fictional-nonce"); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// A refused code is the user's sign-in failing; a rejected app (an expired secret) or an
	// unreachable Microsoft is the portal's, reported as unavailable.
	if _, err := m.Identify(ctx, "other-code", "fictional-verifier", "fictional-nonce"); err == nil || !strings.Contains(err.Error(), "microsoft token") || errors.Is(err, ErrMicrosoftUnavailable) {
		t.Errorf("refused code: %v", err)
	}
	m.ClientSecret = "expired-secret"
	if _, err := m.Identify(ctx, "fictional-code", "fictional-verifier", "fictional-nonce"); !errors.Is(err, ErrMicrosoftUnavailable) {
		t.Errorf("rejected client secret: %v", err)
	}
	down := &Microsoft{TenantID: testTenant, ClientID: testClient, ClientSecret: "x", Issuer: "http://127.0.0.1:1", Client: f.srv.Client()}
	if _, err := down.AuthURL(ctx, "s", "n", "v"); !errors.Is(err, ErrMicrosoftUnavailable) {
		t.Errorf("unreachable Microsoft: %v", err)
	}
}

func TestMicrosoftFromEnv(t *testing.T) {
	env := map[string]string{"MICROSOFT_TENANT_ID": testTenant, "MICROSOFT_CLIENT_ID": testClient,
		"MICROSOFT_CLIENT_SECRET": "fictional-secret", "PUBLIC_URL": "https://project.example.test/"}
	m := MicrosoftFromEnv(func(k string) string { return env[k] })
	if m == nil || m.RedirectURL != "https://project.example.test/api/auth/microsoft/callback" || m.TenantID != testTenant {
		t.Fatalf("configured: %+v", m)
	}
	for k := range env {
		missing := map[string]string{}
		for k2, v := range env {
			if k2 != k {
				missing[k2] = v
			}
		}
		if MicrosoftFromEnv(func(k string) string { return missing[k] }) != nil {
			t.Errorf("configured without %s", k)
		}
	}
}
