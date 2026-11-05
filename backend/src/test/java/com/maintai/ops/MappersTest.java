package com.maintai.ops;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MappersTest {
    @Test
    void machineStatusNeverHidesRiskOrBadData() {
        assertEquals("abnormal", Mappers.machineStatus("AT_RISK", false)); // nguy cơ hiện cả ngoài ca
        assertEquals("degraded", Mappers.machineStatus("DEGRADED", true));
        assertEquals("no-data", Mappers.machineStatus("STALE", true));
        assertEquals("no-data", Mappers.machineStatus("UNKNOWN", true));
        assertEquals("off-hours", Mappers.machineStatus("NORMAL", false));
        assertEquals("active", Mappers.machineStatus("WATCH", true));
    }

    @Test
    void vietnameseNumberFormattingAndPercent() {
        assertEquals("41,3", Mappers.number(41.3, 1));
        assertEquals("1455", Mappers.number(1455, 0));
        assertEquals(87, Mappers.pct(0.8712));
        assertNull(Mappers.pct(null));
        assertEquals(List.of("Độ mòn dụng cụ: 208 phút", "Mô-men xoắn: 41,3 Nm"), Mappers.causeFactors(List.of(
                Map.of("label", "Độ mòn dụng cụ", "unit", "phút", "value", 208.0),
                Map.of("label", "Mô-men xoắn", "unit", "Nm", "value", 41.3))));
    }

    @Test
    void checklistItemIdMatchesFrontend() {
        assertEquals("check-2", Mappers.checklistItemId(Map.of("template_ordinal", 2, "id", 99)));
        assertEquals("item-99", Mappers.checklistItemId(new java.util.HashMap<>(Map.of("id", 99))));
    }
}
