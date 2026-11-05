package com.maintai.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.maintai.support.IntegrationTestBase;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;

/** Bậc 3 — integration: UC01 đăng nhập trên DB thật (mật khẩu PBKDF2 của seed, OTP lưu trong otp_challenges). */
class AuthFlowIT extends IntegrationTestBase {

    MvcResult supervisorLogin(String username, String password) throws Exception {
        return perform(json(post("/api/auth/supervisor/login"),
                "{\"username\":\"" + username + "\",\"password\":\"" + password + "\"}"));
    }

    @Test
    void supervisorLoginIssuesWorkingToken() throws Exception {
        MvcResult r = supervisorLogin("TruongCa.A", "maintai123"); // tên đăng nhập không phân biệt hoa thường
        assertThat(r.getResponse().getStatus()).isEqualTo(200);
        JsonNode b = body(r);
        assertThat(b.path("user").path("role").asText()).isEqualTo("shift_lead");

        JsonNode me = body(perform(as(get("/api/auth/me"), b.path("accessToken").asText())));
        assertThat(me.path("role").asText()).isEqualTo("shift_lead");
        assertThat(me.path("name").asText()).isNotBlank();
    }

    @Test
    void wrongPasswordAndUnknownUserLookIdentical() throws Exception { // không dò được tài khoản
        MvcResult wrong = supervisorLogin("truongca.a", "sai-mat-khau");
        MvcResult unknown = supervisorLogin("khong.ton.tai", "maintai123");
        assertThat(wrong.getResponse().getStatus()).isEqualTo(401);
        assertThat(unknown.getResponse().getStatus()).isEqualTo(401);
        assertThat(body(wrong).path("detail")).isEqualTo(body(unknown).path("detail"));
    }

    @Test
    void technicianCannotUsePasswordLogin() throws Exception {
        assertThat(supervisorLogin("ktv.an", "maintai123").getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void otpFlowWithWrongThenRightCode() throws Exception {
        String phone = "0900000003";
        assertThat(perform(json(post("/api/auth/technician/otp"), "{\"phone\":\"" + phone + "\"}")).getResponse().getStatus())
                .isEqualTo(204);
        MvcResult bad = perform(json(post("/api/auth/technician/verify"), "{\"phone\":\"" + phone + "\",\"code\":\"000000\"}"));
        assertThat(bad.getResponse().getStatus()).isEqualTo(401);

        MvcResult ok = perform(json(post("/api/auth/technician/verify"), "{\"phone\":\"+84900000003\",\"code\":\"" + OTP + "\"}"));
        assertThat(ok.getResponse().getStatus()).isEqualTo(200);
        assertThat(body(ok).path("user").path("role").asText()).isEqualTo("technician");
        assertThat(body(ok).path("user").path("area").asText()).startsWith("Khu ");

        // OTP chỉ dùng một lần
        MvcResult reuse = perform(json(post("/api/auth/technician/verify"), "{\"phone\":\"" + phone + "\",\"code\":\"" + OTP + "\"}"));
        assertThat(reuse.getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void otpForUnknownPhoneStill204() throws Exception {
        assertThat(perform(json(post("/api/auth/technician/otp"), "{\"phone\":\"0999999999\"}")).getResponse().getStatus())
                .isEqualTo(204);
    }

    @Test
    void otpCodeMustBeSixDigits() throws Exception {
        assertThat(perform(json(post("/api/auth/technician/verify"), "{\"phone\":\"0900000001\",\"code\":\"12ab\"}"))
                .getResponse().getStatus()).isEqualTo(422);
    }
}
