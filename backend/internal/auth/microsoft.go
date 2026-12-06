package auth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

// MicrosoftIdentity is who a verified Microsoft sign-in is for.
type MicrosoftIdentity struct {
	ObjectID string // oid: the account's permanent id in the tenant
	TenantID string // tid
	Email    string // email claim; may be empty
	Username string // preferred_username (normally the user principal name); may be empty
	Name     string
}

// Microsoft signs users in with the organisation's Microsoft Entra ID tenant: OpenID
// Connect authorization code flow with PKCE, the app authenticating with its client
// secret. Only accounts of TenantID are accepted.
type Microsoft struct {
	TenantID     string // directory (tenant) ID, a GUID
	ClientID     string // application (client) ID
	ClientSecret string
	RedirectURL  string // https://<portal>/api/auth/microsoft/callback, registered on the app
	// Issuer defaults to https://login.microsoftonline.com/<TenantID>/v2.0 (set by tests).
	Issuer string
	Client *http.Client

	mu       sync.Mutex
	provider *oidc.Provider
}

// ErrMicrosoftUnavailable marks failures of the portal's side rather than the user's
// sign-in: Microsoft cannot be reached, or rejects the app itself (for example an expired
// client secret). Retrying does not help until it is fixed.
var ErrMicrosoftUnavailable = errors.New("Microsoft sign-in unavailable")

// MicrosoftVariables are the settings Microsoft sign-in needs.
var MicrosoftVariables = []string{"MICROSOFT_TENANT_ID", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "PUBLIC_URL"}

// MicrosoftMissing names the Microsoft sign-in settings that are not set.
func MicrosoftMissing(getenv func(string) string) []string {
	var missing []string
	for _, name := range MicrosoftVariables {
		if strings.TrimSpace(getenv(name)) == "" {
			missing = append(missing, name)
		}
	}
	return missing
}

// MicrosoftFromEnv returns the Microsoft sign-in configured by MICROSOFT_TENANT_ID,
// MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET and PUBLIC_URL, or nil when any is missing.
func MicrosoftFromEnv(getenv func(string) string) *Microsoft {
	m := &Microsoft{
		TenantID:     strings.TrimSpace(getenv("MICROSOFT_TENANT_ID")),
		ClientID:     strings.TrimSpace(getenv("MICROSOFT_CLIENT_ID")),
		ClientSecret: getenv("MICROSOFT_CLIENT_SECRET"),
	}
	public := strings.TrimRight(strings.TrimSpace(getenv("PUBLIC_URL")), "/")
	if m.TenantID == "" || m.ClientID == "" || m.ClientSecret == "" || public == "" {
		return nil
	}
	m.RedirectURL = public + "/api/auth/microsoft/callback"
	return m
}

func (m *Microsoft) context(ctx context.Context) context.Context {
	client := m.Client
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	return oidc.ClientContext(ctx, client) // also used by oauth2 for the token request
}

// setup reads the tenant's OpenID configuration once; a failure is retried next time.
func (m *Microsoft) setup(ctx context.Context) (*oidc.Provider, *oauth2.Config, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.provider == nil {
		issuer := m.Issuer
		if issuer == "" {
			issuer = "https://login.microsoftonline.com/" + m.TenantID + "/v2.0"
		}
		p, err := oidc.NewProvider(m.context(ctx), issuer)
		if err != nil {
			return nil, nil, fmt.Errorf("%w: microsoft discovery: %w", ErrMicrosoftUnavailable, err)
		}
		m.provider = p
	}
	endpoint := m.provider.Endpoint()
	endpoint.AuthStyle = oauth2.AuthStyleInParams // client_id and client_secret in the body, as Microsoft documents
	return m.provider, &oauth2.Config{
		ClientID: m.ClientID, ClientSecret: m.ClientSecret, RedirectURL: m.RedirectURL,
		Endpoint: endpoint, Scopes: []string{oidc.ScopeOpenID, "profile", "email"},
	}, nil
}

// AuthURL is the Microsoft sign-in page for a new sign-in. state, nonce and verifier are
// random values the caller keeps for the callback.
func (m *Microsoft) AuthURL(ctx context.Context, state, nonce, verifier string) (string, error) {
	_, cfg, err := m.setup(ctx)
	if err != nil {
		return "", err
	}
	return cfg.AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier),
		// Shared computers: always let the user choose the account.
		oauth2.SetAuthURLParam("prompt", "select_account")), nil
}

// Identify redeems the code returned to the callback and returns the verified identity:
// the ID token's signature, issuer, audience, expiry, nonce and tenant are all checked.
func (m *Microsoft) Identify(ctx context.Context, code, verifier, nonce string) (MicrosoftIdentity, error) {
	p, cfg, err := m.setup(ctx)
	if err != nil {
		return MicrosoftIdentity{}, err
	}
	ctx = m.context(ctx)
	tok, err := cfg.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		// invalid_grant (an expired or used code) is the user's sign-in; a rejected app
		// (invalid_client, unauthorized_client) or no answer at all is the portal's.
		var re *oauth2.RetrieveError
		if !errors.As(err, &re) || re.ErrorCode == "invalid_client" || re.ErrorCode == "unauthorized_client" ||
			(re.Response != nil && re.Response.StatusCode == http.StatusUnauthorized) {
			return MicrosoftIdentity{}, fmt.Errorf("%w: microsoft token: %w", ErrMicrosoftUnavailable, err)
		}
		return MicrosoftIdentity{}, fmt.Errorf("microsoft token: %w", err)
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		return MicrosoftIdentity{}, errors.New("microsoft token: no ID token")
	}
	idt, err := p.VerifierContext(ctx, &oidc.Config{ClientID: m.ClientID}).Verify(ctx, raw)
	if err != nil {
		return MicrosoftIdentity{}, fmt.Errorf("microsoft ID token: %w", err)
	}
	if idt.Nonce == "" || idt.Nonce != nonce {
		return MicrosoftIdentity{}, errors.New("microsoft ID token: nonce mismatch")
	}
	var c struct {
		OID               string `json:"oid"`
		TID               string `json:"tid"`
		Email             string `json:"email"`
		PreferredUsername string `json:"preferred_username"`
		Name              string `json:"name"`
	}
	if err := idt.Claims(&c); err != nil {
		return MicrosoftIdentity{}, fmt.Errorf("microsoft ID token claims: %w", err)
	}
	if c.OID == "" || !strings.EqualFold(c.TID, m.TenantID) {
		return MicrosoftIdentity{}, errors.New("microsoft ID token: not an account of the configured tenant")
	}
	return MicrosoftIdentity{ObjectID: c.OID, TenantID: c.TID, Email: c.Email, Username: c.PreferredUsername, Name: c.Name}, nil
}
