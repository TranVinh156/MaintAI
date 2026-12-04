package com.maintai.simulator;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.config.AppProperties;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Sensor simulator (UC12): phát lại AI4I 2020 tới /api/ingest QUA NGINX, như thiết bị thật.
 * <ul>
 *   <li>Mỗi máy nhận dòng AI4I CÙNG Type (L/M/H) với máy (db/README.md mục 7.3).</li>
 *   <li>Tiêm lỗi data contract theo SIM_FAULT_RATE: thiếu trường, sai kiểu, vượt giới hạn, giá trị đứng yên.</li>
 *   <li>Gửi lại (at-least-once) khi gặp 429/503/5xx/lỗi mạng với CÙNG seq — server idempotent theo (máy, seq).</li>
 * </ul>
 */
@Component
@Profile("simulator")
public class SensorSimulator {
    private static final Logger log = LoggerFactory.getLogger(SensorSimulator.class);
    private static final int MAX_RETRIES = 5;

    private final AppProperties.Simulator cfg;
    private final Path dataPath;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final Random rng;
    private final Map<String, Map<String, Object>> lastValues = new HashMap<>();
    private volatile boolean running = true;
    private Thread loop;

    public SensorSimulator(AppProperties props, ObjectMapper json) {
        this.cfg = props.simulator();
        this.dataPath = Path.of(props.ai4iPath());
        this.json = json;
        this.rng = new Random(cfg.seed());
    }

    @EventListener(ApplicationReadyEvent.class)
    void start() {
        loop = Thread.ofPlatform().name("simulator").start(this::run);
    }

    @PreDestroy
    void stop() {
        running = false;
        if (loop != null) {
            loop.interrupt();
        }
    }

    private void run() {
        Ai4iDataset data;
        try {
            data = Ai4iDataset.load(dataPath);
        } catch (Exception e) {
            log.error("Không đọc được {}: {}", dataPath, e.getMessage());
            return;
        }
        if (data.datasetId() == null) {
            log.warn("Phát lại {} từ {}: file chưa đăng ký trong datasets.json", data.describe(), dataPath);
        } else {
            log.info("Phát lại dataset {} từ {}", data.describe(), dataPath);
        }
        Set<String> only = Arrays.stream(cfg.machines().split(",")).map(String::trim).filter(s -> !s.isEmpty())
                .collect(Collectors.toSet());
        while (running) {
            try {
                List<Map<String, Object>> machines = new ArrayList<>();
                for (JsonNode m : get("/api/ingest/machines")) {
                    if (only.isEmpty() || only.contains(m.path("machineId").asText())) {
                        Map<String, Object> mm = new HashMap<>();
                        mm.put("machineId", m.path("machineId").asText());
                        mm.put("type", m.path("type").asText());
                        mm.put("seq", m.path("lastSeq").asLong());
                        machines.add(mm);
                    }
                }
                log.info("Mô phỏng {} máy, chu kỳ {} s, gửi tới {}", machines.size(), cfg.intervalSeconds(), cfg.apiUrl());
                // Máy CNC gửi SAU khi xong một job: lượt đầu cũng chờ một chu kỳ.
                Thread.sleep((long) (cfg.intervalSeconds() * 1000));
                while (running) {
                    long started = System.nanoTime();
                    for (Map<String, Object> m : machines) {
                        if (!running) {
                            return;
                        }
                        tick(data, m);
                    }
                    long elapsedMs = (System.nanoTime() - started) / 1_000_000;
                    Thread.sleep(Math.max(0, (long) (cfg.intervalSeconds() * 1000) - elapsedMs));
                }
            } catch (InterruptedException e) {
                return;
            } catch (Exception e) {
                log.warn("Chưa kết nối được API ({}), thử lại sau 5 s", e.getMessage());
                try {
                    Thread.sleep(5000);
                } catch (InterruptedException ie) {
                    return;
                }
            }
        }
    }

    private void tick(Ai4iDataset data, Map<String, Object> m) throws Exception {
        String code = (String) m.get("machineId");
        boolean failure = rng.nextDouble() < cfg.failureRate();
        List<Ai4iDataset.Row> pool = data.pool((String) m.get("type"), failure);
        Ai4iDataset.Row row = pool.get(rng.nextInt(pool.size()));
        Map<String, Object> values = new LinkedHashMap<>(row.values());
        String fault = null;
        if (rng.nextDouble() < cfg.faultRate()) {
            fault = injectFault(values, lastValues.get(code));
        }
        long seq = (Long) m.get("seq") + 1;
        m.put("seq", seq);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("machineId", code);
        body.put("seq", seq);
        body.put("sourceRowId", row.udi());
        body.put("measuredAt", OffsetDateTime.now(ZoneOffset.UTC).toString());
        body.put("values", values);
        JsonNode out = send(body);
        lastValues.put(code, values);
        if (out != null) {
            String level = out.path("prediction").path("alertLevel").asText();
            if (!"NORMAL".equals(level) || fault != null) {
                log.info("{} seq {}{} -> {} {} risk={} alert={}", code, seq, fault == null ? "" : " [lỗi tiêm: " + fault + "]",
                        out.path("qualityStatus").asText(), level, out.path("prediction").path("riskScore"),
                        out.path("alert").path("id").asText("-"));
            }
        }
    }

    private String injectFault(Map<String, Object> v, Map<String, Object> last) {
        List<String> kinds = new ArrayList<>(List.of("missing", "wrong_type", "out_of_range"));
        if (last != null) {
            kinds.add("stuck");
        }
        String kind = kinds.get(rng.nextInt(kinds.size()));
        List<String> keys = new ArrayList<>(v.keySet());
        switch (kind) {
            case "missing" -> v.remove(keys.get(rng.nextInt(keys.size())));
            case "wrong_type" -> {
                String k = keys.get(rng.nextInt(keys.size()));
                v.put(k, v.get(k) + "?");
            }
            case "out_of_range" -> v.put("airTemperatureK", 420.0);
            default -> {
                v.clear();
                v.putAll(last);
            }
        }
        return kind;
    }

    private JsonNode get(String path) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(cfg.apiUrl() + path)).timeout(Duration.ofSeconds(10))
                .header("X-API-Key", cfg.apiKey()).GET().build();
        HttpResponse<String> resp = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() != 200) {
            throw new IllegalStateException("HTTP " + resp.statusCode());
        }
        return json.readTree(resp.body());
    }

    private JsonNode send(Map<String, Object> body) throws Exception {
        byte[] payload = json.writeValueAsBytes(body);
        for (int attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                HttpRequest req = HttpRequest.newBuilder(URI.create(cfg.apiUrl() + "/api/ingest")).timeout(Duration.ofSeconds(10))
                        .header("X-API-Key", cfg.apiKey()).header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofByteArray(payload)).build();
                HttpResponse<String> resp = http.send(req, HttpResponse.BodyHandlers.ofString());
                int s = resp.statusCode();
                if (s < 300) {
                    return json.readTree(resp.body());
                }
                if (s == 429 || s >= 500) {
                    long wait = resp.headers().firstValue("Retry-After").map(Long::parseLong).orElse(1L << attempt);
                    log.warn("{} seq {}: HTTP {}, gửi lại sau {} s", body.get("machineId"), body.get("seq"), s, wait);
                    Thread.sleep(Math.min(wait, 60) * 1000);
                    continue;
                }
                log.error("{} seq {} bị từ chối: HTTP {} {}", body.get("machineId"), body.get("seq"), s,
                        resp.body().substring(0, Math.min(200, resp.body().length())));
                return null;
            } catch (java.io.IOException e) {
                log.warn("{} seq {}: lỗi mạng {}, thử lại", body.get("machineId"), body.get("seq"), e.getMessage());
                Thread.sleep((1L << attempt) * 1000);
            }
        }
        log.error("{} seq {}: bỏ cuộc sau {} lần", body.get("machineId"), body.get("seq"), MAX_RETRIES);
        return null;
    }
}
