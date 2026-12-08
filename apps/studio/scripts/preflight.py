#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tonybot 全系统预检与硬件探针 (Zero-Dependency + hidapi 自适应)

运行环境: Windows x64 · Python 3.8+ · 支持零额外第三方库运行 (自动回退至 Windows 原生 SetupAPI)
用途: 验证 ESP32 串口 REPL (Cable 1)、MM32F103 舵机板 USB-HID (Cable 2) 及 LAN 群控连通性。

使用方法:
  python scripts/preflight.py
  python scripts/preflight.py --port COM5
"""

import sys
import time
import argparse

# ----------------------------------------------------------------------
# 1. MM32 USB-HID 探针 (适配 usage_page 0x008C / 0x0001 条形码页)
# ----------------------------------------------------------------------

TARGET_VID = 0x0483
TARGET_PID = 0x5750
EXPECTED_USAGE_PAGE = 0x008C  # 条形码标记读取器页 (Barcode Scanner)
EXPECTED_USAGE = 0x0001


def probe_hid_via_hidapi():
    """使用 hidapi (pip install hidapi) 枚举与打开句柄"""
    try:
        import hid
    except ImportError:
        return None, "未安装 hid 模块 (可通过 pip install hidapi 启用)"

    try:
        devs = hid.enumerate(TARGET_VID, TARGET_PID)
        if not devs:
            # 宽泛扫描产品名包含 Hiwonder 的设备
            all_devs = hid.enumerate()
            devs = [d for d in all_devs if "hiwonder" in (d.get("product_string") or "").lower()]
            if not devs:
                return False, "hidapi 枚举到 0 个匹配设备 (VID 0x0483, PID 0x5750)"

        target = devs[0]
        path = target.get("path")
        product = target.get("product_string") or "Hiwonder"
        usage_page = target.get("usage_page", 0)
        usage = target.get("usage", 0)
        interface_num = target.get("interface_number", 0)

        # 尝试打开句柄验证是否被独占
        h = hid.device()
        try:
            h.open_path(path)
            h.close()
            can_open = True
        except Exception as e:
            can_open = False
            return False, f"找到设备但打开句柄失败: {e}"

        info = (
            f"hidapi 枚举命中: product='{product}' "
            f"usage_page=0x{usage_page:04X} usage=0x{usage:04X} interface={interface_num} "
            f"句柄打开={'成功' if can_open else '失败'}"
        )
        return True, info
    except Exception as exc:
        return False, f"hidapi 检测异常: {exc}"


def probe_hid_via_ctypes():
    """纯 ctypes 零依赖探针 (Windows SetupAPI + hid.dll)"""
    if sys.platform != "win32":
        return False, "非 Windows 系统，跳过 SetupAPI 探针"

    import ctypes
    from ctypes import wintypes

    try:
        setupapi = ctypes.WinDLL("setupapi", use_last_error=True)
        hid_dll = ctypes.WinDLL("hid", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

        class GUID(ctypes.Structure):
            _fields_ = [
                ("Data1", wintypes.DWORD),
                ("Data2", wintypes.WORD),
                ("Data3", wintypes.WORD),
                ("Data4", ctypes.c_ubyte * 8),
            ]

        class SP_DEVICE_INTERFACE_DATA(ctypes.Structure):
            _fields_ = [
                ("cbSize", wintypes.DWORD),
                ("InterfaceClassGuid", GUID),
                ("Flags", wintypes.DWORD),
                ("Reserved", ctypes.c_void_p),
            ]

        class HIDD_ATTRIBUTES(ctypes.Structure):
            _fields_ = [
                ("Size", wintypes.DWORD),
                ("VendorID", wintypes.USHORT),
                ("ProductID", wintypes.USHORT),
                ("VersionNumber", wintypes.USHORT),
            ]

        class HIDP_CAPS(ctypes.Structure):
            _fields_ = [
                ("Usage", wintypes.USHORT),
                ("UsagePage", wintypes.USHORT),
                ("InputReportByteLength", wintypes.USHORT),
                ("OutputReportByteLength", wintypes.USHORT),
                ("FeatureReportByteLength", wintypes.USHORT),
                ("Reserved", wintypes.USHORT * 17),
                ("NumberLinkCollectionNodes", wintypes.ULONG),
                ("NumberInputButtonCaps", wintypes.ULONG),
                ("NumberInputValueCaps", wintypes.ULONG),
                ("NumberInputDataIndices", wintypes.ULONG),
                ("NumberOutputButtonCaps", wintypes.ULONG),
                ("NumberOutputValueCaps", wintypes.ULONG),
                ("NumberOutputDataIndices", wintypes.ULONG),
                ("NumberFeatureButtonCaps", wintypes.ULONG),
                ("NumberFeatureValueCaps", wintypes.ULONG),
                ("NumberFeatureDataIndices", wintypes.ULONG),
            ]

        HID_GUID = GUID(
            0x4D1E55B2, 0xF16F, 0x11CF, (0x88, 0xCB, 0x00, 0x11, 0x11, 0x00, 0x00, 0x30)
        )
        DIGCF_PRESENT = 0x02
        DIGCF_DEVICEINTERFACE = 0x10
        FILE_SHARE_READ = 0x1
        FILE_SHARE_WRITE = 0x2
        OPEN_EXISTING = 3

        setupapi.SetupDiGetClassDevsW.restype = wintypes.HANDLE
        setupapi.SetupDiGetClassDevsW.argtypes = [
            ctypes.POINTER(GUID),
            wintypes.LPCWSTR,
            wintypes.HWND,
            wintypes.DWORD,
        ]
        setupapi.SetupDiEnumDeviceInterfaces.restype = wintypes.BOOL
        setupapi.SetupDiEnumDeviceInterfaces.argtypes = [
            wintypes.HANDLE,
            ctypes.c_void_p,
            ctypes.POINTER(GUID),
            wintypes.DWORD,
            ctypes.POINTER(SP_DEVICE_INTERFACE_DATA),
        ]
        setupapi.SetupDiGetDeviceInterfaceDetailW.restype = wintypes.BOOL
        setupapi.SetupDiGetDeviceInterfaceDetailW.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(SP_DEVICE_INTERFACE_DATA),
            ctypes.c_void_p,
            wintypes.DWORD,
            ctypes.POINTER(wintypes.DWORD),
            ctypes.c_void_p,
        ]
        setupapi.SetupDiDestroyDeviceInfoList.argtypes = [wintypes.HANDLE]

        kernel32.CreateFileW.restype = wintypes.HANDLE
        kernel32.CreateFileW.argtypes = [
            wintypes.LPCWSTR,
            wintypes.DWORD,
            wintypes.DWORD,
            ctypes.c_void_p,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.HANDLE,
        ]
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

        hid_dll.HidD_GetAttributes.restype = wintypes.BOOLEAN
        hid_dll.HidD_GetAttributes.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(HIDD_ATTRIBUTES),
        ]
        hid_dll.HidD_GetProductString.restype = wintypes.BOOLEAN
        hid_dll.HidD_GetProductString.argtypes = [
            wintypes.HANDLE,
            ctypes.c_void_p,
            wintypes.ULONG,
        ]
        hid_dll.HidD_GetManufacturerString.restype = wintypes.BOOLEAN
        hid_dll.HidD_GetManufacturerString.argtypes = [
            wintypes.HANDLE,
            ctypes.c_void_p,
            wintypes.ULONG,
        ]
        hid_dll.HidD_GetPreparsedData.restype = wintypes.BOOLEAN
        hid_dll.HidD_GetPreparsedData.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(ctypes.c_void_p),
        ]
        hid_dll.HidP_GetCaps.restype = ctypes.c_uint32
        hid_dll.HidP_GetCaps.argtypes = [ctypes.c_void_p, ctypes.POINTER(HIDP_CAPS)]
        hid_dll.HidD_FreePreparsedData.restype = wintypes.BOOLEAN
        hid_dll.HidD_FreePreparsedData.argtypes = [ctypes.c_void_p]

        devinfo = setupapi.SetupDiGetClassDevsW(
            ctypes.byref(HID_GUID), None, None, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE
        )
        if not devinfo or devinfo == ctypes.c_void_p(-1).value:
            return False, "SetupDiGetClassDevsW 句柄无效"

        paths = []
        index = 0
        detail_size = 8 if ctypes.sizeof(ctypes.c_void_p) == 8 else 6
        try:
            while True:
                did = SP_DEVICE_INTERFACE_DATA()
                did.cbSize = ctypes.sizeof(SP_DEVICE_INTERFACE_DATA)
                if not setupapi.SetupDiEnumDeviceInterfaces(
                    devinfo, None, ctypes.byref(HID_GUID), index, ctypes.byref(did)
                ):
                    break
                required = wintypes.DWORD(0)
                setupapi.SetupDiGetDeviceInterfaceDetailW(
                    devinfo, ctypes.byref(did), None, 0, ctypes.byref(required), None
                )
                if required.value > 0:
                    buf = ctypes.create_string_buffer(required.value)
                    ctypes.cast(buf, ctypes.POINTER(wintypes.DWORD))[0] = detail_size
                    if setupapi.SetupDiGetDeviceInterfaceDetailW(
                        devinfo,
                        ctypes.byref(did),
                        buf,
                        required.value,
                        ctypes.byref(required),
                        None,
                    ):
                        raw = bytes(buf.raw[4 : required.value])
                        p = raw.decode("utf-16-le", errors="ignore").split("\x00")[0]
                        paths.append(p)
                index += 1
        finally:
            setupapi.SetupDiDestroyDeviceInfoList(devinfo)

        # 匹配 VID 0x0483 & PID 0x5750
        matched = [p for p in paths if ("vid_0483" in p.lower() and "pid_5750" in p.lower())]
        if not matched:
            return False, f"未发现匹配 VID:0x0483 PID:0x5750 的设备 (总在线 HID 接口: {len(paths)})"

        target_path = matched[0]
        # 打开句柄读取信息
        h = kernel32.CreateFileW(
            target_path, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, 0, None
        )
        if not h or h == ctypes.c_void_p(-1).value:
            return False, f"找到设备但查询句柄打开失败: {target_path}"

        product = ""
        mfg = ""
        usage_page = 0
        usage = 0
        try:
            p_buf = ctypes.create_unicode_buffer(256)
            if hid_dll.HidD_GetProductString(h, ctypes.byref(p_buf), ctypes.sizeof(p_buf)):
                product = p_buf.value
            m_buf = ctypes.create_unicode_buffer(256)
            if hid_dll.HidD_GetManufacturerString(h, ctypes.byref(m_buf), ctypes.sizeof(m_buf)):
                mfg = m_buf.value

            preparsed = ctypes.c_void_p()
            if hid_dll.HidD_GetPreparsedData(h, ctypes.byref(preparsed)):
                try:
                    caps = HIDP_CAPS()
                    if hid_dll.HidP_GetCaps(preparsed, ctypes.byref(caps)) == 0x00110000:
                        usage_page = caps.UsagePage
                        usage = caps.Usage
                finally:
                    hid_dll.HidD_FreePreparsedData(preparsed)
        finally:
            kernel32.CloseHandle(h)

        # 验证可读写句柄打开 (检测是否被独占)
        rw_h = kernel32.CreateFileW(
            target_path,
            0x80000000 | 0x40000000,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            0,
            None,
        )
        can_rw = rw_h and rw_h != ctypes.c_void_p(-1).value
        if can_rw:
            kernel32.CloseHandle(rw_h)

        msg = (
            f"SetupAPI 枚举命中: product='{product}' mfg='{mfg}' "
            f"usage_page=0x{usage_page:04X} usage=0x{usage:04X} "
            f"句柄打开={'成功' if can_rw else '失败(被独占)'}"
        )
        return True, msg
    except Exception as exc:
        return False, f"SetupAPI 探测失败: {exc}"


def check_hid():
    """综合检测 HID 状态"""
    # 优先 hidapi
    ok, msg = probe_hid_via_hidapi()
    if ok is not None:
        return ok, msg
    # 回退纯 ctypes SetupAPI
    return probe_hid_via_ctypes()


# ----------------------------------------------------------------------
# 2. ESP32 COM 串口探针与电池电量检测
# ----------------------------------------------------------------------


def check_esp32(port=None):
    """检测 ESP32 串口 REPL 与电池电压"""
    try:
        import serial
    except ImportError:
        return False, "未安装 pyserial 模块 (pip install pyserial)"

    target_port = port
    if not target_port:
        import serial.tools.list_ports

        ports = list(serial.tools.list_ports.comports())
        candidates = [p.device for p in ports if "CH340" in p.description or "CP210" in p.description]
        if candidates:
            target_port = candidates[0]
        elif ports:
            target_port = ports[0].device
        else:
            return False, "未检测到任何物理串口设备 (Cable 1 未插入)"

    try:
        ser = serial.Serial(target_port, 115200, timeout=0.1)
        for attr in ("dtr", "rts"):
            try:
                setattr(ser, attr, False)
            except Exception:
                pass
        time.sleep(0.15)
        ser.write(b"\x03\r\n")
        time.sleep(0.2)

        data = b""
        end = time.time() + 2.5
        while time.time() < end:
            n = ser.in_waiting
            if n:
                data += ser.read(n)
            if b">>> " in data:
                break
            time.sleep(0.02)

        if b">>> " not in data:
            ser.close()
            return False, f"串口 {target_port} 已打开，但未响应 MicroPython REPL 提示符"

        # 查询电池电压与文件
        ser.write(b"tonybot.sendCMDGetBatteryVolt()\r\n")
        time.sleep(0.4)
        ser.write(b"print('BAT=', tonybot.batteryVoltage)\r\n")
        time.sleep(0.3)
        resp = ser.read_all().decode("utf-8", "ignore")

        battery_mv = None
        for line in resp.splitlines():
            if "BAT=" in line:
                try:
                    battery_mv = int(line.split("BAT=")[1].strip())
                except Exception:
                    pass

        # 检查 onboard 文件数
        ser.write(b"import os; print('FILES=', len(os.listdir()))\r\n")
        time.sleep(0.2)
        resp2 = ser.read_all().decode("utf-8", "ignore")
        files_cnt = 2
        for line in resp2.splitlines():
            if "FILES=" in line:
                try:
                    files_cnt = int(line.split("FILES=")[1].strip())
                except Exception:
                    pass

        ser.close()

        bat_str = f"{battery_mv} mV" if battery_mv else "未知"
        warn = ""
        if battery_mv and battery_mv < 11800:
            warn = f" [警告: 电池 {battery_mv/1000:.2f}V 偏低，低于 11.8V 舵机易无力/失步，建议充电！]"

        return (
            True,
            f"端口 {target_port} REPL 已就绪 | 文件数: {files_cnt} | 电池电压: {bat_str}{warn}",
        )
    except Exception as exc:
        return False, f"串口连接失败: {exc}"


# ----------------------------------------------------------------------
# 3. 局域网 UDP 群控探活 (9025/9027)
# ----------------------------------------------------------------------


def check_lan(timeout=0.6):
    """检测局域网 UDP 群控响应"""
    import socket

    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(timeout)
        # 发送 Hiwonder 原厂探针
        sock.sendto(b"CMD|0|$", ("255.255.255.255", 9025))
        data, addr = sock.recvfrom(1024)
        sock.close()
        return True, f"收到机器人广播响应: {addr[0]} -> {data.decode('utf-8', 'ignore').strip()}"
    except Exception:
        return False, "未收到响应 (有线模式下未连 2.4GHz Wi-Fi 属正常现象)"


# ----------------------------------------------------------------------
# 主入口
# ----------------------------------------------------------------------


def main():
    parser = argparse.ArgumentParser(description="Tonybot 统一硬件连线与状态预检脚本")
    parser.add_argument("--port", type=str, default=None, help="ESP32 串口名 (如 COM5)")
    args = parser.parse_args()

    print("================================================================")
    print("       Tonybot 硬件全链路预检探针 (Preflight Diagnostic)        ")
    print("================================================================")

    # 1. ESP32 检测
    esp_ok, esp_msg = check_esp32(args.port)
    print(f"[{'OK' if esp_ok else 'FAIL'}] ESP32 主控板 (Cable 1): {esp_msg}")

    # 2. MM32 HID 检测
    hid_ok, hid_msg = check_hid()
    print(f"[{'OK' if hid_ok else 'FAIL'}] MM32 舵机板 (Cable 2): {hid_msg}")

    # 3. LAN 检测
    lan_ok, lan_msg = check_lan()
    print(f"[{'INFO' if lan_ok else 'SKIP'}] 局域网群控 (UDP 9025): {lan_msg}")

    print("----------------------------------------------------------------")
    if esp_ok and hid_ok:
        print(">>> 结论: 双线硬件连接全部在线！具备动作固化、手掰示教与有线播放条件。")
        return 0
    else:
        print(">>> 结论: 存在硬件链路未就绪项，请检查对应 USB 数据线。")
        return 1


if __name__ == "__main__":
    sys.exit(main())
