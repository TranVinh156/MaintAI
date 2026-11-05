package com.maintai.common;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.postgresql.util.PGobject;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.ColumnMapRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Đọc dòng thành Map với kiểu Java "sạch" để ánh xạ và trả JSON:
 * timestamptz -> OffsetDateTime, date -> LocalDate, jsonb -> Map/List, mảng SQL -> List.
 */
@Component
@Profile({"api", "seed"})
public class Rows {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final ColumnMapRowMapper mapper;

    public Rows(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
        this.mapper = new ColumnMapRowMapper() {
            @Override
            protected Object getColumnValue(ResultSet rs, int index) throws SQLException {
                String type = rs.getMetaData().getColumnTypeName(index);
                if ("timestamptz".equals(type)) {
                    return rs.getObject(index, OffsetDateTime.class);
                }
                if ("date".equals(type)) {
                    return rs.getObject(index, LocalDate.class);
                }
                Object v = rs.getObject(index);
                if (v instanceof PGobject pg && ("jsonb".equals(pg.getType()) || "json".equals(pg.getType()))) {
                    try {
                        return pg.getValue() == null ? null : json.readValue(pg.getValue(), Object.class);
                    } catch (Exception e) {
                        throw new SQLException("jsonb không hợp lệ", e);
                    }
                }
                if (v instanceof Array arr) {
                    return Arrays.asList((Object[]) arr.getArray());
                }
                return v;
            }
        };
    }

    public List<Map<String, Object>> list(String sql, Object... args) {
        return jdbc.query(sql, mapper, args);
    }

    public Map<String, Object> one(String sql, Object... args) {
        List<Map<String, Object>> r = list(sql, args);
        return r.isEmpty() ? null : r.get(0);
    }

    public Map<String, Object> require(String what, String sql, Object... args) {
        Map<String, Object> r = one(sql, args);
        if (r == null) {
            throw ApiException.notFound(what);
        }
        return r;
    }
}
