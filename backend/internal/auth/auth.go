// Package auth holds the sign-in primitives: Microsoft Entra ID sign-in (microsoft.go),
// verification of ERP single sign-on tokens, and the hash used for stored tokens. ERP
// tokens signed by the Node.js version verify here unchanged.
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"github.com/Sunsiyam-Resorts/project-monitoring/backend/internal/domain"
)

// Hash is the SHA-256 hex digest used for stored session and challenge tokens.
func Hash(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:])
}

// ErrSSONotConfigured is returned when ERP_SSO_SECRET is missing or shorter than 32 bytes.
var ErrSSONotConfigured = errors.New("ERP sign-in is not configured")

// ErrSSOInvalid is returned for any token that is not a valid, current ERP sign-in.
var ErrSSOInvalid = errors.New("Invalid ERP sign-in")

// SSOVerify checks an ERP sign-in token "payload.signature" (base64url JSON and its
// HMAC-SHA256 under secret) and returns its email and single-use id. The token must be
// for audience "project-monitoring" and current at nowMs, allowing 30 s of clock skew.
func SSOVerify(token, secret string, nowMs int64) (email, jti string, err error) {
	if secret == "" || len(secret) < 32 {
		return "", "", ErrSSONotConfigured
	}
	parts := strings.Split(token, ".")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", "", ErrSSOInvalid
	}
	p, sig := parts[0], parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(p))
	expect := mac.Sum(nil)
	got := nodeBase64(sig)
	if len(got) != len(expect) || subtle.ConstantTimeCompare(got, expect) != 1 {
		return "", "", ErrSSOInvalid
	}
	var claims map[string]any
	if json.Unmarshal(nodeBase64(p), &claims) != nil || claims == nil {
		return "", "", ErrSSOInvalid
	}
	email, okEmail := claims["email"].(string)
	jti, okJTI := claims["jti"].(string)
	now := float64(nowMs)
	if claims["aud"] != "project-monitoring" || !okEmail || !okJTI ||
		!(domain.Number(claims["exp"])*1000+30000 > now) || !(domain.Number(claims["iat"])*1000-30000 < now) {
		return "", "", ErrSSOInvalid
	}
	return email, jti, nil
}

// nodeBase64 decodes like Buffer.from(s, "base64url"): both alphabets, characters
// outside them skipped, decoding stops at "=".
func nodeBase64(s string) []byte {
	var vals []byte
	for i := 0; i < len(s) && s[i] != '='; i++ {
		c := s[i]
		switch {
		case c >= 'A' && c <= 'Z':
			vals = append(vals, c-'A')
		case c >= 'a' && c <= 'z':
			vals = append(vals, c-'a'+26)
		case c >= '0' && c <= '9':
			vals = append(vals, c-'0'+52)
		case c == '+' || c == '-':
			vals = append(vals, 62)
		case c == '/' || c == '_':
			vals = append(vals, 63)
		}
	}
	out := make([]byte, 0, len(vals)*3/4)
	for i := 0; i+1 < len(vals); i += 4 {
		n := len(vals) - i
		out = append(out, vals[i]<<2|vals[i+1]>>4)
		if n > 2 {
			out = append(out, vals[i+1]<<4|vals[i+2]>>2)
		}
		if n > 3 {
			out = append(out, vals[i+2]<<6|vals[i+3])
		}
	}
	return out
}
