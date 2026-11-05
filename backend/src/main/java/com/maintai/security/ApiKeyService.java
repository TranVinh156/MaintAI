package com.maintai.security;

import com.maintai.common.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** API key scope `ingest` cho sensor simulator. DB chỉ lưu sha256 của key; tra theo 10 ký tự đầu. */
@Service
@Profile("api")
public class ApiKeyService {
    private final JdbcTemplate jdbc;

    public ApiKeyService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long requireIngestKey(String key) {
        ApiException bad = ApiException.unauthorized("Thiếu hoặc sai API key.");
        if (key == null || key.length() < 16) {
            throw bad;
        }
        record Row(long id, String hash) {}
        List<Row> rows = jdbc.query("""
                SELECT id, key_hash FROM api_keys
                WHERE key_prefix = ? AND scope = 'ingest' AND revoked_at IS NULL
                  AND (expires_at IS NULL OR expires_at > now())""",
                (rs, i) -> new Row(rs.getLong(1), rs.getString(2)), key.substring(0, 10));
        byte[] digest = sha256Hex(key).getBytes(StandardCharsets.US_ASCII);
        return rows.stream()
                .filter(r -> MessageDigest.isEqual(r.hash().getBytes(StandardCharsets.US_ASCII), digest))
                .findFirst().map(Row::id).orElseThrow(() -> bad);
    }

    public static String sha256Hex(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
