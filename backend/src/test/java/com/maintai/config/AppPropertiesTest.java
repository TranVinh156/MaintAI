package com.maintai.config;

import static org.assertj.core.api.Assertions.assertThat;

import com.maintai.support.TestProps;
import org.junit.jupiter.api.Test;

/** Bậc 1 — unit: các quy tắc suy ra từ cấu hình. */
class AppPropertiesTest {

    @Test
    void otpDevCodeOnlyEffectiveInDev() { // QA-BE-02: OTP cố định ở production = ai cũng đăng nhập được
        assertThat(TestProps.defaults().appEnv("production").otpDevCode("123456").build().effectiveOtpDevCode()).isNull();
        assertThat(TestProps.defaults().appEnv("DEV").otpDevCode(" 123456 ").build().effectiveOtpDevCode()).isEqualTo("123456");
        assertThat(TestProps.defaults().appEnv("dev").otpDevCode("  ").build().effectiveOtpDevCode()).isNull();
    }

    @Test
    void corsOriginsAreTrimmedAndBlankEntriesDropped() {
        AppProperties p = TestProps.defaults().corsOrigins(" http://a:5173 , ,http://b:5173,").build();
        assertThat(p.corsOriginList()).containsExactly("http://a:5173", "http://b:5173");
    }

    @Test
    void zoneIsFactoryTimezone() {
        assertThat(TestProps.defaults().build().zone().getId()).isEqualTo("Asia/Ho_Chi_Minh");
    }
}
