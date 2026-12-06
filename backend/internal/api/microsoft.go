package api

// Microsoft sign-in (see docs/SPECIFICATION.md, Access and login): the only way to sign in
// besides the ERP link. Microsoft authenticates the user (including MFA); the portal only
// admits an active user an Admin has added, matched by email.

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strings"

	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/auth"
	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/domain"
	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/store"
)

const (
	// MicrosoftStartPath starts a Microsoft sign-in; the browser opens it from the sign-in page.
	MicrosoftStartPath = "/api/auth/microsoft"
	// MicrosoftCallbackPath is where Microsoft returns the browser (the app's redirect URI).
	MicrosoftCallbackPath = "/api/auth/microsoft/callback"
	// signInCookie binds a pending sign-in to the browser that started it: it holds the
	// state, nonce and PKCE verifier of that sign-in and is sent only to the callback.
	signInCookie = "portal_signin"
	// microsoftIDField records, on the user, the Microsoft account (object ID) linked at
	// the user's first Microsoft sign-in.
	microsoftIDField = "microsoftId"
)

// Why a Microsoft sign-in did not complete: /?signin=<reason> on the sign-in page.
const (
	signInUnavailable   = "unavailable"    // not configured, Microsoft unreachable, or the app rejected (e.g. expired secret)
	signInFailed        = "failed"         // cancelled, expired, or not a valid sign-in
	signInNotRegistered = "not-registered" // no active portal user for this Microsoft account
)

func (h *handler) secureCookie() string {
	if h.Getenv("NODE_ENV") == "production" {
		return "; Secure"
	}
	return ""
}

func redirect(w http.ResponseWriter, location string) {
	w.Header().Set("Location", location)
	w.WriteHeader(http.StatusSeeOther)
}

// microsoftStart sends the browser to Microsoft's sign-in page.
func (h *handler) microsoftStart(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusMethodNotAllowed)
		w.Write(object{{"error", "Method not allowed"}}.json())
		return
	}
	if h.Microsoft == nil || !h.Store.Configured() {
		if h.Microsoft == nil {
			h.Log.Printf("Microsoft sign-in: not configured, missing %s", strings.Join(auth.MicrosoftMissing(h.Getenv), ", "))
		} else {
			h.Log.Printf("Microsoft sign-in: the database is not configured (DATABASE_URL)")
		}
		redirect(w, "/?signin="+signInUnavailable)
		return
	}
	state, nonce, verifier := token(), token(), token()
	url, err := h.Microsoft.AuthURL(r.Context(), state, nonce, verifier)
	if err != nil {
		h.Log.Printf("Microsoft sign-in: %v", err)
		redirect(w, "/?signin="+signInUnavailable)
		return
	}
	// SameSite=Lax: Microsoft returns the browser with a cross-site top-level GET.
	w.Header().Add("Set-Cookie", signInCookie+"="+state+"."+nonce+"."+verifier+
		"; HttpOnly; SameSite=Lax; Path="+MicrosoftStartPath+"; Max-Age=600"+h.secureCookie())
	redirect(w, url)
}

// microsoftCallback finishes a Microsoft sign-in and starts a portal session, or returns
// the browser to the sign-in page with the reason.
func (h *handler) microsoftCallback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	// The pending sign-in is used once, whatever the outcome.
	w.Header().Add("Set-Cookie", signInCookie+"=; HttpOnly; SameSite=Lax; Path="+MicrosoftStartPath+"; Max-Age=0"+h.secureCookie())
	if reason := h.microsoftSignIn(r.Context(), w, r); reason != "" {
		redirect(w, "/?signin="+reason)
		return
	}
	redirect(w, "/")
}

func (h *handler) microsoftSignIn(ctx context.Context, w http.ResponseWriter, r *http.Request) string {
	if r.Method != http.MethodGet || h.Microsoft == nil || !h.Store.Configured() {
		return signInUnavailable
	}
	q := parseQuery(r.URL.RawQuery)
	state, nonce, verifier, ok := pendingSignIn(r)
	code := domain.String(q.orDefault("code", ""))
	if !ok || q.get("error") != nil || code == "" ||
		subtle.ConstantTimeCompare([]byte(domain.String(q.orDefault("state", ""))), []byte(state)) != 1 {
		return signInFailed
	}
	id, err := h.Microsoft.Identify(ctx, code, verifier, nonce)
	if err != nil {
		h.Log.Printf("Microsoft sign-in: %v", err)
		if errors.Is(err, auth.ErrMicrosoftUnavailable) {
			return signInUnavailable
		}
		return signInFailed
	}
	reason := ""
	err = h.Store.Transaction(ctx, func(s *domain.State, tx store.Tx) error {
		u := microsoftUser(s, id)
		if u == nil {
			reason = signInNotRegistered
			return nil
		}
		if u.Extra == nil {
			u.Extra = domain.Extra{}
		}
		u.Extra[microsoftIDField] = id.ObjectID
		// Sign-in details of the retired password sign-in are no longer kept.
		u.PasswordHash, u.TOTPSecret, u.LastTOTP = nil, nil, nil
		if err := h.session(ctx, tx, u, w); err != nil {
			return err
		}
		account := id.Username
		if account == "" {
			account = id.Email
		}
		audit(s, u, "Signed in with Microsoft", "Microsoft account "+account, h.now())
		return nil
	})
	if err != nil {
		status, msg := h.failure(err)
		h.Log.Printf("Microsoft sign-in: %d %s", status, msg)
		return signInUnavailable
	}
	if reason == signInNotRegistered {
		h.Log.Printf("Microsoft sign-in: no active portal user for %q (%s)", id.Username, id.ObjectID)
	}
	return reason
}

// microsoftUser is the active user for a Microsoft account: the user it is linked to, or
// else the not yet linked user whose email is the account's email or user name. A user
// linked to another Microsoft account is never matched by email.
func microsoftUser(s *domain.State, id auth.MicrosoftIdentity) *domain.User {
	active := func(u *domain.User) bool { return domain.Truthy(domain.Field(u, "active")) }
	for _, u := range s.Users {
		if linked, _ := u.Extra[microsoftIDField].(string); linked != "" && linked == id.ObjectID {
			if active(u) {
				return u
			}
			return nil
		}
	}
	for _, u := range s.Users {
		email := domain.Lower(domain.String(domain.DynString(u.Email)))
		if linked, _ := u.Extra[microsoftIDField].(string); linked != "" || email == "" || !active(u) {
			continue
		}
		if email == domain.Lower(id.Email) || email == domain.Lower(id.Username) {
			return u
		}
	}
	return nil
}

// pendingSignIn reads the browser's pending sign-in cookie.
func pendingSignIn(r *http.Request) (state, nonce, verifier string, ok bool) {
	c, err := r.Cookie(signInCookie)
	if err != nil {
		return "", "", "", false
	}
	parts := strings.Split(c.Value, ".")
	if len(parts) != 3 {
		return "", "", "", false
	}
	for _, p := range parts {
		if len(p) != 64 || !lowerHex(p) {
			return "", "", "", false
		}
	}
	return parts[0], parts[1], parts[2], true
}
