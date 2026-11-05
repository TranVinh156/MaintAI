package com.maintai.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.maintai.common.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

/** Bậc 1 — unit: phân quyền theo vai trò và theo khu. */
class CurrentUserTest {
    static final CurrentUser LEAD_A = new CurrentUser(1, "Trưởng ca A", "shift_lead", 1, "Khu A");
    static final CurrentUser ADMIN = new CurrentUser(2, "Admin", "admin", null, null);
    static final CurrentUser TECH_A = new CurrentUser(3, "KTV A", "technician", 1, "Khu A");
    static final CurrentUser MANAGER = new CurrentUser(4, "QLSX", "production_manager", null, null);

    @Test
    void roleFlags() {
        assertThat(TECH_A.isTechnician()).isTrue();
        assertThat(LEAD_A.isLead()).isTrue();
        assertThat(ADMIN.isLead()).isTrue();
        assertThat(ADMIN.isAdmin()).isTrue();
        assertThat(MANAGER.isLead()).isFalse();
    }

    @Test
    void requireRoleRejectsOtherRolesWith403() {
        assertThat(LEAD_A.requireRole(CurrentUser.LEADS)).isSameAs(LEAD_A);
        assertThatThrownBy(() -> TECH_A.requireRole(CurrentUser.LEADS))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> MANAGER.requireRole(CurrentUser.LEADS)).isInstanceOf(ApiException.class);
    }

    @Test
    void leadManagesOnlyOwnAreaAdminManagesAll() {
        assertThat(LEAD_A.requireAreaManager(1)).isSameAs(LEAD_A);
        assertThatThrownBy(() -> LEAD_A.requireAreaManager(2))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThat(ADMIN.requireAreaManager(2)).isSameAs(ADMIN);
        assertThatThrownBy(() -> TECH_A.requireAreaManager(1)).isInstanceOf(ApiException.class);
    }

    @Test
    void leadWithoutHomeAreaManagesNothing() {
        CurrentUser lead = new CurrentUser(5, "Trưởng ca mới", "shift_lead", null, null);
        assertThatThrownBy(() -> lead.requireAreaManager(1)).isInstanceOf(ApiException.class);
    }
}
