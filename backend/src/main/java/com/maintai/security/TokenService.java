package com.maintai.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.common.ApiException;
import com.maintai.config.AppProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/**
 * Token phiên HS256 kiểu JWT, ký bằng SESSION_SECRET. Đổi secret thì mọi phiên cũ mất hiệu lực.
 * QA-BE-02: từ chối khởi động khi secret trống, là giá trị mẫu hoặc ngắn hơn 32 ký tự;
 * riêng APP_ENV=dev thì sinh secret ngẫu nhiên cho tiến trình.
 */
@Service
@Profile("api")
public class TokenService {
    private static final Logger log = LoggerFactory.getLogger(TokenService.class);
    static final Set<String> KNOWN_WEAK = Set.of("", "dev-only-change-me", "change-me", "changeme", "secret");
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder UNB64 = Base64.getUrlDecoder();

    private final byte[] key;
    private final long ttlSeconds;
    private final ObjectMapper json = new ObjectMapper();

    @Autowired
    public TokenService(AppProperties props) {
        this(resolveSecret(props.sessionSecret(), props.isDev()), props.sessionTtlSeconds());
    }

    TokenService(String secret, long ttlSeconds) {
        this.key = secret.getBytes(StandardCharsets.UTF_8);
        this.ttlSeconds = ttlSeconds;
    }

    static String resolveSecret(String configured, boolean dev) {
        String v = configured == null ? "" : configured.trim();
        if (!KNOWN_WEAK.contains(v.toLowerCase()) && v.length() >= 32) {
            return v;
        }
        if (dev) {
            log.warn("SESSION_SECRET yếu hoặc chưa đặt: APP_ENV=dev nên dùng secret ngẫu nhiên cho tiến trình này.");
            byte[] r = new byte[48];
            new SecureRandom().nextBytes(r);
            return B64.encodeToString(r);
        }
        throw new IllegalStateException("SESSION_SECRET phải được đặt, dài >= 32 ký tự và không phải giá trị mẫu "
                + "(hoặc đặt APP_ENV=dev cho môi trường phát triển).");
    }

    public String issue(long userId, String role) {
        long now = Instant.now().getEpochSecond();
        try {
            String header = B64.encodeToString(json.writeValueAsBytes(Map.of("alg", "HS256", "typ", "JWT")));
            String payload = B64.encodeToString(json.writeValueAsBytes(
                    Map.of("sub", String.valueOf(userId), "role", role, "iat", now, "exp", now + ttlSeconds)));
            return header + "." + payload + "." + B64.encodeToString(sign(header + "." + payload));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Trả user id nếu token hợp lệ và chưa hết hạn. */
    public long verify(String token) {
        ApiException invalid = ApiException.unauthorized("Phiên đăng nhập không hợp lệ hoặc đã hết hạn.");
        String[] parts = token == null ? new String[0] : token.split("\\.");
        if (parts.length != 3) {
            throw invalid;
        }
        try {
            if (!MessageDigest.isEqual(sign(parts[0] + "." + parts[1]), UNB64.decode(parts[2]))) {
                throw invalid;
            }
            JsonNode claims = json.readTree(UNB64.decode(parts[1]));
            if (claims.path("exp").asLong(0) < Instant.now().getEpochSecond()) {
                throw invalid;
            }
            return Long.parseLong(claims.path("sub").asText());
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw invalid;
        }
    }

    private byte[] sign(String data) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
    }
}
