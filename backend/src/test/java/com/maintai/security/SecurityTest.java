package com.maintai.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.maintai.auth.AuthController;
import com.maintai.common.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SecurityTest {
    static final String STRONG = "qa-unit-secret-0123456789abcdef-0123";

    @ParameterizedTest
    @ValueSource(strings = {"", "dev-only-change-me", "change-me", "short-secret"})
    void weakSessionSecretRefusedOutsideDev(String secret) { // QA-BE-02
        assertThrows(IllegalStateException.class, () -> TokenService.resolveSecret(secret, false));
        String dev = TokenService.resolveSecret(secret, true);
        assertNotEquals(secret, dev);
        assertTrue(dev.length() >= 32);
    }

    @Test
    void nullSecretRefused() {
        assertThrows(IllegalStateException.class, () -> TokenService.resolveSecret(null, false));
    }

    @Test
    void strongSecretUsedAsIs() {
        assertEquals(STRONG, TokenService.resolveSecret(STRONG, false));
    }

    @Test
    void tokenRoundTripAndTamper() {
        TokenService t = new TokenService(STRONG, 3600);
        String token = t.issue(42, "shift_lead");
        assertEquals(42, t.verify(token));
        String[] p = token.split("\\.");
        String forged = p[0] + "." + p[1].substring(0, p[1].length() - 2) + "x" + p[1].charAt(p[1].length() - 1) + "." + p[2];
        assertThrows(ApiException.class, () -> t.verify(forged));
        assertThrows(ApiException.class, () -> new TokenService(STRONG + "x", 3600).verify(token));
        assertThrows(ApiException.class, () -> t.verify("abc"));
    }

    @Test
    void expiredTokenRejected() {
        TokenService t = new TokenService(STRONG, -10);
        assertThrows(ApiException.class, () -> t.verify(t.issue(1, "admin")));
    }

    @Test
    void demoPasswordHashFromMockSeedVerifies() {
        String seeded = "pbkdf2_sha256$200000$bWFpbnRhaS1kZW1vLXNhbHQ=$ccWYFvXZIu+Ge2OMpAD1O/8itwvmdpl3/jOK8EuZk/U=";
        assertTrue(PasswordHasher.verify("maintai123", seeded));
        assertFalse(PasswordHasher.verify("maintai124", seeded));
        assertFalse(PasswordHasher.verify("maintai123", "!demo-invalid-hash"));
        assertTrue(PasswordHasher.verify("abc", PasswordHasher.hash("abc")));
    }

    @Test
    void apiKeyHashMatchesMockSeed() {
        assertEquals("ac842c15ef4938226f34a3bb065160613b1c79f4b3e1ffab46ac66a3bab472e1",
                ApiKeyService.sha256Hex("mk_ingest_demo_7f3a9c2e5b1d4f60"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"0900000001", "+84900000001", "84900000001", "090 000 0001", " 0900-000-001 "})
    void phoneFormatsNormalizeToE164(String phone) {
        assertEquals("+84900000001", AuthController.normalizePhone(phone));
    }
}
