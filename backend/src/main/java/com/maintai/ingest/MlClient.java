package com.maintai.ingest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.config.AppProperties;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Gọi ML Component (ml/serve.py) — bước 3–4 của kiến trúc. ML chỉ trả risk_score và model_version;
 * so ngưỡng thuộc tầng server ({@link PolicyService}).
 */
@Component
@Profile({"api", "seed"})
public class MlClient {

    public static class MlUnavailable extends Exception {
        public MlUnavailable(String message, Throwable cause) {
            super(message, cause);
        }
    }

    public record Explanation(String feature, double value, double contribution) {}

    /** contractVersion: data contract mà ML đã dùng để nhận bản ghi; null khi ML cũ không gửi (coi như lệch). */
    public record Result(String status, Double riskScore, Map<String, Double> failureTypeScores, String modelVersion,
                         String contractVersion, List<Explanation> explanations, List<String> errors, double latencyMs) {
        public boolean ok() {
            return "OK".equals(status);
        }

        public String topFailureType() {
            return failureTypeScores.entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse(null);
        }
    }

    private final AppProperties props;
    private final ObjectMapper json;
    private final HttpClient http;

    public MlClient(AppProperties props, ObjectMapper json) {
        this.props = props;
        this.json = json;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofMillis(props.mlTimeoutMs())).build();
    }

    public Result predict(Map<String, Object> record, boolean explain) throws MlUnavailable {
        if ("rules".equalsIgnoreCase(props.inferenceMode())) {
            throw new MlUnavailable("INFERENCE_MODE=rules", null);
        }
        long t0 = System.nanoTime();
        try {
            byte[] body = json.writeValueAsBytes(Map.of("record", record, "explain", explain));
            HttpRequest req = HttpRequest.newBuilder(URI.create(props.mlUrl() + "/predict"))
                    .timeout(Duration.ofMillis(props.mlTimeoutMs()))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
            HttpResponse<byte[]> resp = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
            if (resp.statusCode() != 200) {
                throw new MlUnavailable("ML HTTP " + resp.statusCode(), null);
            }
            JsonNode n = json.readTree(resp.body());
            Map<String, Double> scores = new LinkedHashMap<>();
            n.path("failure_type_scores").fields().forEachRemaining(e -> scores.put(e.getKey(), e.getValue().asDouble()));
            List<Explanation> ex = new ArrayList<>();
            n.path("explanations").forEach(e -> ex.add(new Explanation(e.path("feature").asText(),
                    e.path("value").asDouble(), e.path("contribution").asDouble())));
            List<String> errors = new ArrayList<>();
            n.path("errors").forEach(e -> errors.add(e.asText()));
            JsonNode risk = n.get("risk_score");
            return new Result(n.path("status").asText(), risk == null || risk.isNull() ? null : risk.asDouble(), scores,
                    n.path("model_version").asText(null), n.path("contract_version").asText(null), ex, errors,
                    (System.nanoTime() - t0) / 1e6);
        } catch (MlUnavailable e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new MlUnavailable("bị ngắt", e);
        } catch (Exception e) {
            throw new MlUnavailable(e.getClass().getSimpleName() + ": " + e.getMessage(), e);
        }
    }

    public Map<String, Object> health() {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(props.mlUrl() + "/health"))
                    .timeout(Duration.ofSeconds(2)).GET().build();
            HttpResponse<byte[]> resp = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("ok", resp.statusCode() == 200);
            if (resp.statusCode() == 200) {
                out.putAll(json.readValue(resp.body(), Map.class));
            }
            return out;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Map.of("ok", false);
        } catch (Exception e) {
            return Map.of("ok", false, "error", e.getClass().getSimpleName());
        }
    }
}
