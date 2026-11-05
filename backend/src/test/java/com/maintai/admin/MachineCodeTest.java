package com.maintai.admin;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

/** Mã máy V008: loại + mã khu + 4 số. Loại máy phải tách đúng để chuyển khu giữ nguyên loại. */
class MachineCodeTest {
    @Test
    void machineKindStripsAreaAndSequence() {
        assertEquals("CNC", AdminController.machineKind("CNCA0004", "A"));
        assertEquals("CNC", AdminController.machineKind("CNCD0011", "D"));
        assertEquals("TIEN", AdminController.machineKind("TIENB0002", "B"));
        assertEquals("CNC", AdminController.machineKind("CNCX10001", "X1"));
    }

    @Test
    void machineKindFallsBackWhenCodeDoesNotMatchArea() {
        // Mã không chứa mã khu hiện tại (dữ liệu lạ): lấy toàn bộ phần chữ trước số thứ tự.
        assertEquals("CNC", AdminController.machineKind("CNC9999", "A"));
        assertEquals("ROBOTB", AdminController.machineKind("ROBOTB0001", "C"));
        assertEquals("CNC", AdminController.machineKind("X0001", "A"));
    }
}
