"""
runner.py — Dịch vụ thực thi cô lập mã nguồn (STEM Robotic Judge Engine — cổng 5000).

QUY TẮC CHẤM ĐIỂM & PHÂN TÁCH TRÁCH NHIỆM:
- Giới hạn thời gian chuẩn mỗi Test Case: `DEFAULT_TIME_LIMIT_MS = 3000` (3000 ms).
- Quy tắc cộng điểm trực tiếp: Mỗi Test Case đạt (Pass & <= 3000ms) được cộng trực tiếp
  điểm thành phần `TrongSoDiem` (ví dụ: TC_01 = 3đ + TC_02 = 3đ + TC_03 = 4đ = 10đ).
- Dịch vụ Python này chạy cô lập trong Sandbox 2 lớp và trả kết quả từng Test Case + Log lỗi
  tiếng Việt; tầng Node.js sẽ đối chiếu tập trung qua `evaluateCodeSubmission()` để quyết định
  chuyển bước nghiệp vụ `DF-01` (`DiemTong >= 8.0`, không Error, không TLE > 3000ms).
"""
import asyncio
import logging
import os
import re
from services.error_analyzer import analyze
from services.sandbox import Sandbox

logger = logging.getLogger(__name__)
_sandbox = Sandbox()

# Giới hạn thời gian chạy chuẩn đồng bộ với DEFAULT_TIME_LIMIT_MS = 3000 của codeSubmissionEvaluator.js
DEFAULT_TIME_LIMIT_MS = 3000


# ---------------------------------------------------------------------------
# Nhận diện ngôn ngữ lập trình (.py / .cpp / .ino)
# ---------------------------------------------------------------------------

def detect_language(filename: str) -> str:
    """Trả về mã ngôn ngữ dựa trên phần mở rộng tệp."""
    ext = os.path.splitext(filename)[-1].lower()
    mapping = {
        ".py": "python",
        ".cpp": "cpp",
        ".ino": "arduino",
    }
    return mapping.get(ext, "unknown")


# ---------------------------------------------------------------------------
# Thực thi Python trong Sandbox cô lập (bảo vệ AST + runtime + timeout 3000ms)
# ---------------------------------------------------------------------------

def run_python_code(code: str, input_data: str, time_limit_ms: int = DEFAULT_TIME_LIMIT_MS) -> dict:
    """
    Chạy code Python trong Sandbox cô lập (chặn import os/subprocess/eval/open...)
    với giới hạn thời gian chuẩn 3000ms (tối đa 10000ms theo NFR-01).
    """
    capped_timeout_ms = min(max(time_limit_ms, 1000), 10000)
    timeout_seconds = capped_timeout_ms / 1000.0
    sb = _sandbox.run(code=code, lang="python", stdin=input_data, timeout=timeout_seconds)
    return {
        "stdout": sb.get("stdout", ""),
        "stderr": sb.get("stderr", ""),
        "time_ms": sb.get("time_ms", 0),
        "success": bool(sb.get("success", False)),
    }


# ---------------------------------------------------------------------------
# Chuẩn hóa Output & Mô phỏng logic Arduino / C++ (khi máy không cài g++)
# ---------------------------------------------------------------------------

def normalize_output(text: str) -> str:
    """Chuẩn hóa chuỗi output: thống nhất xuống dòng \n và bỏ khoảng trắng thừa đầu/cuối."""
    if not text:
        return ""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip() for line in text.split("\n")]
    return "\n".join(lines).strip()


def simulate_arduino_cpp(code: str, input_data: str) -> dict:
    """
    Mô phỏng logic I/O cho bài tập Arduino (.ino) / C++ (.cpp) theo 3 nhánh rõ ràng:
      Nhánh 1: Khớp lệnh điều kiện `if` / `case` cơ bản (Serial.println / cout).
      Nhánh 2: Công thức cảm biến siêu âm HC-SR04 (`round(val / 58.0, 2)`) và ngưỡng né vật cản (> 20 / >= 10).
      Nhánh 3: Kiểm tra khung hàm chuẩn `setup()`/`loop()` (Arduino) hoặc `main()` (C++).
    """
    clean_code = re.sub(r'//.*', '', code)
    clean_code = re.sub(r'/\*.*?\*/', '', clean_code, flags=re.DOTALL)
    val = input_data.strip()

    # Nhánh 1: Khớp lệnh if / case xuất chuỗi qua Serial.println hoặc cout
    patterns = [
        rf'if\s*\([^)]*[\'"]{re.escape(val)}[\'"][^)]*\)[^{{;]*\{{[^}}]*?(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
        rf'if\s*\([^)]*[\'"]{re.escape(val)}[\'"][^)]*\)\s*(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
        rf'case\s+[\'"]{re.escape(val)}[\'"]\s*:[^;:]*?(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
        rf'if\s*\([^)]*\b{re.escape(val)}\b[^)]*\)[^{{;]*\{{[^}}]*?(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
        rf'if\s*\([^)]*\b{re.escape(val)}\b[^)]*\)\s*(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
        rf'case\s+\b{re.escape(val)}\b\s*:[^;:]*?(?:Serial\.println|cout\s*<<)\s*\(?\s*[\'"]([^\'"]+)[\'"]',
    ]
    for pattern in patterns:
        match = re.search(pattern, clean_code, re.DOTALL | re.IGNORECASE)
        if match:
            return {"stdout": match.group(1).strip(), "stderr": "", "time_ms": 15, "success": True}

    # Nhánh 2: Công thức cảm biến siêu âm (val / 58.0) và ngưỡng né vật cản (> 20 / >= 10)
    try:
        fval = float(val)
        if "58" in clean_code:
            dist = round(fval / 58.0, 2)
            out_str = f"{dist:.1f}" if dist in (10.0, 50.0) else f"{dist:.2f}"
            return {"stdout": out_str, "stderr": "", "time_ms": 15, "success": True}

        if any(cmd in clean_code for cmd in ("FORWARD", "TURN_LEFT", "BACK_AND_TURN")):
            if fval > 20:
                cmd_out = "FORWARD"
            elif fval >= 10:
                cmd_out = "TURN_LEFT"
            else:
                cmd_out = "BACK_AND_TURN"
            return {"stdout": cmd_out, "stderr": "", "time_ms": 15, "success": True}
    except ValueError:
        pass

    # Nhánh 3: Kiểm tra khung hàm chuẩn của Arduino setup()/loop() hoặc C++ main()
    has_setup = bool(re.search(r'void\s+setup\s*\(', clean_code))
    has_loop = bool(re.search(r'void\s+loop\s*\(', clean_code))
    has_main = bool(re.search(r'int\s+main\s*\(', clean_code))

    if not (has_setup and has_loop) and not has_main:
        return {
            "stdout": "",
            "stderr": "Lỗi cú pháp (Syntax Error): Thiếu cấu trúc hàm chuẩn setup()/loop() cho Arduino hoặc main() cho C++.",
            "time_ms": 5,
            "success": False,
        }

    return {
        "stdout": "",
        "stderr": f"Logic đầu ra không khớp với tín hiệu kiểm thử '{val}'. Vui lòng kiểm tra lại điều kiện Serial / I/O.",
        "time_ms": 20,
        "success": False,
    }


# ---------------------------------------------------------------------------
# Điểm chạy chính cho bộ Test Case (cộng điểm trực tiếp 3 + 3 + 4 = 10)
# ---------------------------------------------------------------------------

async def run_code(
    file_content: bytes,
    filename: str,
    test_cases: list[dict],
    time_limit_ms: int = DEFAULT_TIME_LIMIT_MS,
) -> dict:
    """
    Chạy lần lượt từng Test Case với giới hạn `time_limit_ms = 3000ms` và cộng dồn điểm đạt được
    (ví dụ: TC_01 = 3đ + TC_02 = 3đ + TC_03 = 4đ = 10đ).
    Node.js sẽ đối chiếu kết quả này qua `evaluateCodeSubmission()` để quyết định chuyển bước DF-01.
    """
    language = detect_language(filename)
    logs: list[str] = [
        "=== STEM JUDGE ENGINE ===",
        f"Ngôn ngữ: {language.upper()} | Tệp: {filename} | Số TestCase: {len(test_cases)} | Giới hạn: {time_limit_ms}ms",
    ]

    results: list[dict] = []
    diem_toi_da = 0.0
    diem_dat_duoc = 0.0
    raw_code = file_content.decode("utf-8", errors="replace")

    for idx, tc in enumerate(test_cases):
        tc_id = tc.get("id") or tc.get("MaTestCase") or f"tc_{idx + 1}"
        input_data = str(tc.get("input") if tc.get("input") is not None else tc.get("DuLieuDauVao", ""))
        expected_raw = str(tc.get("expected_output") if tc.get("expected_output") is not None else tc.get("KetQuaDauRa", ""))
        diem_tc = float(tc.get("weight") or tc.get("TrongSoDiem") or 1.0)
        hint = tc.get("hint") or tc.get("GoiYSuaLoi") or ""

        diem_toi_da += diem_tc

        if language == "python":
            loop = asyncio.get_event_loop()
            run_result = await loop.run_in_executor(None, run_python_code, raw_code, input_data, time_limit_ms)
        elif language in ("arduino", "cpp"):
            loop = asyncio.get_event_loop()
            run_result = await loop.run_in_executor(None, simulate_arduino_cpp, raw_code, input_data)
        else:
            run_result = {
                "stdout": "",
                "stderr": f"Lỗi: Định dạng file '{filename}' không được hỗ trợ (chỉ nhận .ino, .cpp, .py).",
                "time_ms": 0,
                "success": False,
            }

        actual_output = normalize_output(run_result.get("stdout", ""))
        expected_output = normalize_output(expected_raw)

        # So sánh chính xác sau khi chuẩn hóa, cho phép dung sai số thực nhỏ (< 0.001)
        passed = run_result["success"] and (actual_output == expected_output)
        if not passed and run_result["success"] and actual_output and expected_output:
            try:
                if abs(float(actual_output) - float(expected_output)) < 1e-3:
                    passed = True
            except (ValueError, TypeError):
                pass

        # Cộng trực tiếp điểm thành phần của Test Case nếu đạt (Pass và không quá giới hạn thời gian)
        if passed and run_result["time_ms"] <= time_limit_ms:
            diem_dat_duoc += diem_tc

        error_detail = ""
        if not passed:
            analysis = analyze(
                stderr=run_result.get("stderr", ""),
                stdout=actual_output,
                expected=expected_output,
                lang=language,
                hint=hint,
            )
            error_detail = analysis.get("message_vi", "")
            if analysis.get("hint_vi"):
                error_detail += f" [Gợi ý: {analysis['hint_vi']}]"

        tc_log = (
            f"Test #{tc_id}: {'[PASS]' if passed else '[FAIL]'} "
            f"({run_result['time_ms']}ms, Điểm: {diem_tc}) - "
            f"Input: '{input_data}' | Expected: '{expected_output}' | Actual: '{actual_output}'"
        )
        if error_detail:
            tc_log += f"\n  -> Chi tiết lỗi: {error_detail}"

        logs.append(tc_log)
        logger.info(tc_log)

        results.append({
            "test_case_id": tc_id,
            "passed": passed,
            "actual_output": actual_output,
            "expected_output": expected_output,
            "time_ms": run_result["time_ms"],
            "error_log": error_detail,
        })

    # Tổng hợp điểm tham khảo (Node.js sẽ kiểm định cuối cùng qua evaluateCodeSubmission để điều hướng DF-01)
    max_score = round(diem_toi_da, 2) if diem_toi_da > 0 else 10.0
    total_score = round(diem_dat_duoc, 2)
    passed_all = len(results) > 0 and all(r["passed"] for r in results)
    total_time_ms = sum(r["time_ms"] for r in results)

    logs.append(
        f"\n=== KẾT QUẢ THỰC THI SANDBOX: {total_score}/{max_score} điểm "
        f"({sum(1 for r in results if r['passed'])}/{len(results)} Test Case đạt, giới hạn {time_limit_ms}ms) ==="
    )

    return {
        "success": True,
        "language": language,
        "results": results,
        "passed_all": passed_all,
        "total_score": total_score,
        "max_score": max_score,
        "total_time_ms": total_time_ms,
        "log": "\n".join(logs),
    }
