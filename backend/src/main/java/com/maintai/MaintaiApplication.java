package com.maintai;

import com.maintai.config.AppProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * MaintAI backend. Một jar, chọn vai trò bằng Spring profile (xem application.yml):
 * api (Server), worker (Worker &amp; RAG + Guard), simulator, seed.
 */
@SpringBootApplication
@EnableScheduling
@EnableConfigurationProperties(AppProperties.class)
public class MaintaiApplication {
    public static void main(String[] args) {
        SpringApplication.run(MaintaiApplication.class, args);
    }
}
