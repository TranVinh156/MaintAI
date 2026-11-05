package com.maintai.security;

import com.maintai.common.ApiException;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@Profile({"api", "seed"})
public class UserRepository {
    private final JdbcTemplate jdbc;

    public UserRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public CurrentUser load(long userId) {
        List<CurrentUser> rows = jdbc.query("""
                SELECT u.id, u.full_name, u.role_code, u.home_area_id, a.name AS area_name
                FROM users u LEFT JOIN areas a ON a.id = u.home_area_id
                WHERE u.id = ? AND u.disabled_at IS NULL""",
                (rs, i) -> new CurrentUser(rs.getLong("id"), rs.getString("full_name"), rs.getString("role_code"),
                        rs.getObject("home_area_id", Integer.class), rs.getString("area_name")),
                userId);
        if (rows.isEmpty()) {
            throw ApiException.unauthorized("Tài khoản không tồn tại hoặc đã bị khoá.");
        }
        return rows.get(0);
    }

    public CurrentUser loadByUsername(String username) {
        Long id = jdbc.queryForObject("SELECT id FROM users WHERE username = ?", Long.class, username);
        return load(id);
    }
}
