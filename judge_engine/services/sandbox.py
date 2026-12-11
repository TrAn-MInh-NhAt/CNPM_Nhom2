"""
sandbox.py — Môi trường chạy mã nguồn cô lập cho STEM Judge Engine (cổng 5000).
Hỗ trợ: Python (.py), C++ (.cpp), Arduino (.ino).
Bảo vệ 2 lớp đối với Python:
  1. Kiểm tra tĩnh AST trước khi chạy (chặn import os, subprocess, shutil, socket, eval, exec, open...).
  2. Chạy trong tiến trình con `-I` và thư mục tạm độc lập có bọc runtime guard + giới hạn thời gian 3000ms.
"""
import ast
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Optional

# Thư mục chứa arduino_mock.h
_SERVICES_DIR = os.path.dirname(os.path.abspath(__file__))

# Danh sách module và hàm hệ thống bị cấm trong Python Sandbox
FORBIDDEN_PY_MODULES = {
    "os", "subprocess", "shutil", "socket",
    "importlib", "ctypes", "pty", "multiprocessing"
}
FORBIDDEN_PY_CALLS = {"eval", "exec", "open", "__import__", "compile", "breakpoint"}
FORBIDDEN_PY_ATTRS = {"system", "popen", "execv", "spawn", "remove", "unlink", "rmdir"}


def validate_python_security(code: str) -> Optional[str]:
    """
    Phân tích AST mã nguồn Python trước khi thực thi.
    Trả về thông báo Lỗi Bảo mật nếu phát hiện thư viện hoặc hàm nguy hiểm; ngược lại trả về None.
    """
    try:
        tree = ast.parse(code)
    except SyntaxError:
        # Để tiến trình Python thực thi trả về SyntaxError chi tiết cho error_analyzer phân tích
        return None

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root_mod = alias.name.split(".")[0]
                if root_mod in FORBIDDEN_PY_MODULES:
                    return f"Lỗi Bảo mật (Security Error): Thư viện '{root_mod}' bị cấm sử dụng trong môi trường chấm bài cô lập."
        elif isinstance(node, ast.ImportFrom):
            if node.module:
                root_mod = node.module.split(".")[0]
                if root_mod in FORBIDDEN_PY_MODULES:
                    return f"Lỗi Bảo mật (Security Error): Thư viện '{root_mod}' bị cấm sử dụng trong môi trường chấm bài cô lập."
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in FORBIDDEN_PY_CALLS:
                return f"Lỗi Bảo mật (Security Error): Hàm hệ thống '{node.func.id}()' bị cấm sử dụng trong môi trường chấm bài cô lập."
            if isinstance(node.func, ast.Attribute) and node.func.attr in FORBIDDEN_PY_ATTRS:
                return f"Lỗi Bảo mật (Security Error): Phương thức hệ thống '.{node.func.attr}()' bị cấm sử dụng."
    return None


class Sandbox:
    """Chạy code học sinh trong tiến trình con và thư mục tạm cô lập."""

    DEFAULT_TIMEOUT = 3.0  # giây (3000ms) — khớp DEFAULT_TIME_LIMIT_MS trong codeSubmissionEvaluator.js

    def run(
        self,
        code: str,
        lang: str,
        stdin: str = "",
        timeout: Optional[float] = None,
    ) -> dict:
        """
        Chạy code và trả về dict:
        {stdout, stderr, exit_code, time_ms, lang, success, is_tle, is_error}
        """
        t = timeout if (timeout is not None and timeout > 0) else self.DEFAULT_TIMEOUT
        if lang == "python":
            return self._run_python(code, stdin, t)
        elif lang in ("cpp", "arduino"):
            return self._run_cpp(code, stdin, t, lang)
        else:
            return {
                "stdout": "",
                "stderr": f"Ngôn ngữ '{lang}' không được hỗ trợ. Chỉ nhận .py, .cpp, .ino.",
                "exit_code": -1,
                "time_ms": 0,
                "lang": lang,
                "success": False,
                "is_tle": False,
                "is_error": True,
            }

    # ------------------------------------------------------------------
    def _run_python(self, code: str, stdin: str, timeout: float) -> dict:
        # Lớp 1: Chặn thư viện & hàm nguy hiểm bằng phân tích tĩnh AST
        sec_err = validate_python_security(code)
        if sec_err:
            return {
                "stdout": "",
                "stderr": sec_err,
                "exit_code": -1,
                "time_ms": 0,
                "lang": "python",
                "success": False,
                "is_tle": False,
                "is_error": True,
            }

        # Lớp 2: Thực thi trong thư mục tạm độc lập kèm lớp bảo vệ runtime
        sandbox_dir = tempfile.mkdtemp(prefix="stem_py_")
        script_path = os.path.join(sandbox_dir, "student_code.py")
        runner_path = os.path.join(sandbox_dir, "_sandbox_guard.py")

        guard_source = (
            "import builtins, sys\n"
            "with open(sys.argv[1], 'r', encoding='utf-8') as _f:\n"
            "    _student_src = _f.read()\n"
            "_code_obj = compile(_student_src, sys.argv[1], 'exec')\n"
            "_orig_exec = builtins.exec\n"
            "_FORBIDDEN_MODS = {'os', 'subprocess', 'shutil', 'socket', 'importlib', 'ctypes', 'pty', 'multiprocessing'}\n"
            "_orig_import = builtins.__import__\n"
            "def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):\n"
            "    root = str(name).split('.')[0]\n"
            "    if root in _FORBIDDEN_MODS:\n"
            "        raise ImportError(f\"Lỗi Bảo mật (Security Error): Thư viện '{root}' bị cấm sử dụng.\")\n"
            "    return _orig_import(name, globals, locals, fromlist, level)\n"
            "def _blocked_fn(fn_name):\n"
            "    def _raiser(*args, **kwargs):\n"
            "        raise PermissionError(f\"Lỗi Bảo mật (Security Error): Hàm '{fn_name}()' bị cấm sử dụng.\")\n"
            "    return _raiser\n"
            "builtins.__import__ = _safe_import\n"
            "for _fn in ('eval', 'exec', 'open', 'compile', 'breakpoint'):\n"
            "    setattr(builtins, _fn, _blocked_fn(_fn))\n"
            "_orig_exec(_code_obj, {'__name__': '__main__', '__file__': sys.argv[1]})\n"
        )

        proc = None
        start = time.monotonic()
        try:
            with open(script_path, "w", encoding="utf-8") as f:
                f.write(code)
            with open(runner_path, "w", encoding="utf-8") as f:
                f.write(guard_source)

            env = os.environ.copy()
            env["PYTHONIOENCODING"] = "utf-8"
            env["PYTHONNOUSERSITE"] = "1"

            start = time.monotonic()
            proc = subprocess.Popen(
                [sys.executable, "-I", runner_path, script_path],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                cwd=sandbox_dir,
                env=env,
            )
            stdout, stderr = proc.communicate(input=stdin, timeout=timeout)
            elapsed = int((time.monotonic() - start) * 1000)

            return {
                "stdout": stdout or "",
                "stderr": stderr or "",
                "exit_code": proc.returncode,
                "time_ms": elapsed,
                "lang": "python",
                "success": (proc.returncode == 0),
                "is_tle": False,
                "is_error": (proc.returncode != 0),
            }
        except subprocess.TimeoutExpired:
            if proc is not None:
                try:
                    proc.kill()
                    proc.communicate(timeout=1)
                except Exception:
                    pass
            limit_ms = int(timeout * 1000)
            elapsed = int((time.monotonic() - start) * 1000)
            return {
                "stdout": "",
                "stderr": f"Lỗi Time Limit Exceeded: Chương trình chạy quá thời gian cho phép ({limit_ms} ms).",
                "exit_code": -1,
                # Đảm bảo time_ms > limit_ms để codeSubmissionEvaluator.js kích hoạt cờ TLE chuẩn xác
                "time_ms": max(limit_ms + 1, elapsed),
                "lang": "python",
                "success": False,
                "is_tle": True,
                "is_error": True,
            }
        except Exception as e:
            return {
                "stdout": "",
                "stderr": f"Lỗi thực thi (Runtime Error): {e}",
                "exit_code": -1,
                "time_ms": 0,
                "lang": "python",
                "success": False,
                "is_tle": False,
                "is_error": True,
            }
        finally:
            shutil.rmtree(sandbox_dir, ignore_errors=True)

    # ------------------------------------------------------------------
    def _run_cpp(self, code: str, stdin: str, timeout: float, lang: str) -> dict:
        """Compile bằng g++ (-std=c++17) kèm arduino_mock.h và chạy trong thư mục tạm cô lập."""
        if not self._has_gpp():
            return self._fallback_cpp(code, stdin, lang)

        sandbox_dir = tempfile.mkdtemp(prefix="stem_cpp_")
        src_path = os.path.join(sandbox_dir, "main.cpp")
        exe_path = os.path.join(sandbox_dir, "program.exe" if os.name == "nt" else "program")

        source_to_compile = code
        if lang == "arduino" and not re.search(r'\bint\s+main\s*\(', code):
            source_to_compile = (
                code + "\n\n"
                "int main() {\n"
                "    setup();\n"
                "    loop();\n"
                "    return 0;\n"
                "}\n"
            )

        proc = None
        run_start = time.monotonic()
        try:
            with open(src_path, "w", encoding="utf-8") as f:
                f.write(source_to_compile)

            include_flag = []
            if lang == "arduino":
                mock_path = os.path.join(_SERVICES_DIR, "arduino_mock.h")
                include_flag = [f"-include{mock_path}"]

            compile_cmd = [
                "g++", "-std=c++17", "-O0", "-o", exe_path, src_path
            ] + include_flag

            comp_start = time.monotonic()
            comp = subprocess.run(
                compile_cmd,
                capture_output=True,
                text=True,
                timeout=15.0,
                encoding="utf-8",
                errors="replace",
                cwd=sandbox_dir,
            )
            if comp.returncode != 0:
                return {
                    "stdout": "",
                    "stderr": comp.stderr,
                    "exit_code": comp.returncode,
                    "time_ms": int((time.monotonic() - comp_start) * 1000),
                    "lang": lang,
                    "success": False,
                    "is_tle": False,
                    "is_error": True,
                }

            run_start = time.monotonic()
            proc = subprocess.Popen(
                [exe_path],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                cwd=sandbox_dir,
            )
            stdout, stderr = proc.communicate(input=stdin, timeout=timeout)
            elapsed = int((time.monotonic() - run_start) * 1000)
            return {
                "stdout": stdout or "",
                "stderr": stderr or "",
                "exit_code": proc.returncode,
                "time_ms": elapsed,
                "lang": lang,
                "success": (proc.returncode == 0),
                "is_tle": False,
                "is_error": (proc.returncode != 0),
            }
        except subprocess.TimeoutExpired:
            if proc is not None:
                try:
                    proc.kill()
                    proc.communicate(timeout=1)
                except Exception:
                    pass
            limit_ms = int(timeout * 1000)
            elapsed = int((time.monotonic() - run_start) * 1000)
            return {
                "stdout": "",
                "stderr": f"Lỗi Time Limit Exceeded: Chương trình chạy quá thời gian cho phép ({limit_ms} ms).",
                "exit_code": -1,
                "time_ms": max(limit_ms + 1, elapsed),
                "lang": lang,
                "success": False,
                "is_tle": True,
                "is_error": True,
            }
        except Exception:
            return self._fallback_cpp(code, stdin, lang)
        finally:
            shutil.rmtree(sandbox_dir, ignore_errors=True)

    def _has_gpp(self) -> bool:
        try:
            subprocess.run(["g++", "--version"], capture_output=True, timeout=3)
            return True
        except (FileNotFoundError, subprocess.TimeoutExpired):
            return False

    def _fallback_cpp(self, code: str, stdin: str, lang: str) -> dict:
        """Fallback Evaluator bằng mô phỏng logic khi máy không có g++."""
        from services.runner import simulate_arduino_cpp
        result = simulate_arduino_cpp(code, stdin)
        result["lang"] = lang
        result["exit_code"] = 0 if result.get("success") else 1
        result["is_tle"] = False
        result["is_error"] = not result.get("success", False)
        return result
