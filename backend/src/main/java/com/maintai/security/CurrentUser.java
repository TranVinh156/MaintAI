package com.maintai.security;

import com.maintai.common.ApiException;
import java.util.Arrays;

/** Người dùng của request, đọc lại từ bảng users ở MỖI request (khoá hay đổi vai trò có hiệu lực ngay). */
public record CurrentUser(long id, String fullName, String role, Integer homeAreaId, String homeAreaName) {
    public static final String[] SUPERVISOR_ROLES = {"shift_lead", "admin", "production_manager", "ml_engineer"};
    public static final String[] LEADS = {"shift_lead", "admin"};

    public boolean isTechnician() {
        return "technician".equals(role);
    }

    public boolean isAdmin() {
        return "admin".equals(role);
    }

    public boolean isLead() {
        return Arrays.asList(LEADS).contains(role);
    }

    /** Trưởng ca chỉ quản lý khu của mình; admin quản lý mọi khu. */
    public CurrentUser requireAreaManager(int areaId) {
        requireRole(LEADS);
        if (!isAdmin() && (homeAreaId == null || homeAreaId != areaId)) {
            throw ApiException.forbidden("Bạn chỉ quản lý được khu mình phụ trách.");
        }
        return this;
    }

    public CurrentUser requireRole(String... roles) {
        if (Arrays.stream(roles).noneMatch(role::equals)) {
            throw ApiException.forbidden("Vai trò của bạn không được thực hiện thao tác này.");
        }
        return this;
    }
}
