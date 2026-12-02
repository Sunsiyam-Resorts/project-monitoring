package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

// Ported from tests/auth.test.mjs.

const ssoSecret = "ssssssssssssssssssssssssssssssss"

func ssoToken(claims map[string]any, key string) string {
	b, _ := json.Marshal(claims)
	p := base64.RawURLEncoding.EncodeToString(b)
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(p))
	return p + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func ssoClaims(change map[string]any) map[string]any {
	c := map[string]any{"aud": "project-monitoring", "email": "Finance@example.test", "iat": 1000, "exp": 1060, "jti": "abc"}
	for k, v := range change {
		c[k] = v
	}
	return c
}

func TestERPSignInTokensVerifySignatureAudienceAndExpiry(t *testing.T) {
	email, jti, err := SSOVerify(ssoToken(ssoClaims(nil), ssoSecret), ssoSecret, 1030000)
	if err != nil || email != "Finance@example.test" || jti != "abc" {
		t.Fatalf("valid token: %q %q %v", email, jti, err)
	}
	invalid := map[string]struct {
		token  string
		secret string
		now    int64
	}{
		"other key":      {ssoToken(ssoClaims(nil), strings.Repeat("x", 32)), ssoSecret, 1030000},
		"other audience": {ssoToken(ssoClaims(map[string]any{"aud": "other"}), ssoSecret), ssoSecret, 1030000},
		"expired":        {ssoToken(ssoClaims(nil), ssoSecret), ssoSecret, 1091000},
		"not yet issued": {ssoToken(ssoClaims(nil), ssoSecret), ssoSecret, 969000},
		"not a token":    {"not-a-token", ssoSecret, 1030000},
		"short secret":   {ssoToken(ssoClaims(nil), ssoSecret), "short", 1030000},
		"no jti":         {ssoToken(ssoClaims(map[string]any{"jti": 5}), ssoSecret), ssoSecret, 1030000},
		"null":           {"null", ssoSecret, 1030000},
	}
	_, sig, _ := strings.Cut(ssoToken(ssoClaims(nil), ssoSecret), ".")
	forged, _ := json.Marshal(ssoClaims(map[string]any{"email": "admin@example.test"}))
	invalid["swapped payload"] = struct {
		token  string
		secret string
		now    int64
	}{base64.RawURLEncoding.EncodeToString(forged) + "." + sig, ssoSecret, 1030000}
	for name, c := range invalid {
		if _, _, err := SSOVerify(c.token, c.secret, c.now); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, _, err := SSOVerify("a.b", "", 0); err != ErrSSONotConfigured {
		t.Fatalf("missing secret: %v", err)
	}
}

// Vectors produced by the Node.js implementation (lib/auth.mjs) with fictional values:
// ERP tokens signed the Node way must verify here.

func TestNodeCompatibilityVectors(t *testing.T) {
	token := "eyJhdWQiOiJwcm9qZWN0LW1vbml0b3JpbmciLCJlbWFpbCI6IkZpbmFuY2UuT2ZmaWNlckBleGFtcGxlLnRlc3QiLCJpYXQiOjE3OTQ3MzQ0MDAsImV4cCI6MTc5NDczNDQ2MCwianRpIjoiZmljdGlvbmFsLWp0aS0wMDAxIn0.r1Zp7TRfvq8aHaiMGgCjFActXQEQFAzuafKPLB0tkKY"
	email, jti, err := SSOVerify(token, "fictional-erp-sso-secret-0123456789abcdef", 1794734430000)
	if err != nil || email != "Finance.Officer@example.test" || jti != "fictional-jti-0001" {
		t.Fatalf("Node-signed ERP token: %q %q %v", email, jti, err)
	}
	// Node's base64url decoder also accepts padding and the standard alphabet.
	if _, _, err := SSOVerify(token+"=", "fictional-erp-sso-secret-0123456789abcdef", 1794734430000); err != nil {
		t.Fatalf("padded signature: %v", err)
	}
}

func TestHash(t *testing.T) {
	if Hash("abc") != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatal("Hash is not SHA-256 hex")
	}
}
