#!/usr/bin/env python3
"""Extract local PDF/image text with Poppler and Tesseract, without network access.

Usage: material-ocr.py input [output]
       material-ocr.py --check

The optional output selects the library protocol: stream UTF-8 pages to a file.
Otherwise emit one JSON object containing text, with the interactive size limits.
"""

import contextlib
import csv
import io
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import warnings


MAX_IMAGE_PIXELS = 40_000_000
MAX_PAGES = 15
MAX_TEXT = 120_000
LANGUAGES = ("chi_sim", "chi_tra", "eng")
SUPPORTED_IMAGES = {".png", ".jpg", ".jpeg", ".webp"}
_active_process = None
# Node supplies a private job group so its hard deadline can kill every parser.
# A standalone CLI keeps the original per-command process-group cleanup.
MANAGED_GROUP = (
    os.name == "posix"
    and os.environ.get("MATERIAL_OCR_MANAGED_GROUP") == "1"
    and os.getpgrp() == os.getpid()
)


class ExtractionError(Exception):
    def __init__(self, message, status=1):
        super().__init__(message)
        self.status = status


class ExtractionCancelled(Exception):
    pass


def _cancel(_signum, _frame):
    raise ExtractionCancelled()


def _stop_process(process):
    """Reap the process and its group, including children retaining its pipes."""
    if process is None:
        return
    try:
        if os.name == "posix" and not MANAGED_GROUP:
            os.killpg(process.pid, signal.SIGTERM)
        elif process.poll() is None:
            process.terminate()
    except (ProcessLookupError, PermissionError):
        pass
    try:
        process.wait(timeout=1)
    except subprocess.TimeoutExpired:
        pass
    # The group may outlive its leader, so kill it even if wait() has succeeded.
    try:
        if os.name == "posix" and not MANAGED_GROUP:
            os.killpg(process.pid, signal.SIGKILL)
        elif process.poll() is None:
            process.kill()
    except (ProcessLookupError, PermissionError):
        pass
    with contextlib.suppress(subprocess.TimeoutExpired):
        process.wait(timeout=1)
    for stream in (process.stdout, process.stderr):
        if stream is not None:
            stream.close()


def run_command(arguments, message, timeout=120, status=1):
    """Run an argv list in an isolated group; never expose dependency diagnostics."""
    global _active_process
    process = None
    environment = dict(os.environ, LC_ALL="C", LANG="C")
    try:
        # Keep a signal between spawning and storing the handle from orphaning a child.
        can_mask = hasattr(signal, "pthread_sigmask")
        previous_mask = None
        if can_mask:
            previous_mask = signal.pthread_sigmask(
                signal.SIG_BLOCK, {signal.SIGTERM, signal.SIGINT}
            )
        try:
            process = subprocess.Popen(
                arguments,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=environment,
                start_new_session=(os.name == "posix" and not MANAGED_GROUP),
                # This CLI is single-threaded. Undo the parent's short spawn-time
                # mask before exec so cancellation reaches the OCR tool normally.
                preexec_fn=(
                    lambda: signal.pthread_sigmask(signal.SIG_SETMASK, previous_mask)
                ) if can_mask else None,
            )
            _active_process = process
        finally:
            if can_mask:
                signal.pthread_sigmask(signal.SIG_SETMASK, previous_mask)
        output, diagnostics = process.communicate(timeout=timeout)
        if process.returncode != 0:
            raise ExtractionError(message, status)
        return output.decode("utf-8", errors="replace"), diagnostics.decode(
            "utf-8", errors="replace"
        )
    except (FileNotFoundError, PermissionError, OSError):
        raise ExtractionError("文字提取依赖无法运行，请检查本地OCR环境", 69) from None
    except subprocess.TimeoutExpired:
        if status == 69:
            raise ExtractionError("文字提取依赖检查超时，请检查本地OCR环境", 69) from None
        raise ExtractionError("文字提取超时，请拆分资料后重试") from None
    finally:
        # Defer cancellation while cleaning up, then deliver any pending signal.
        cleanup_mask = None
        previous_handlers = {}
        if hasattr(signal, "pthread_sigmask"):
            cleanup_mask = signal.pthread_sigmask(
                signal.SIG_BLOCK, {signal.SIGTERM, signal.SIGINT}
            )
        else:
            for signum in (signal.SIGTERM, signal.SIGINT):
                previous_handlers[signum] = signal.signal(signum, signal.SIG_IGN)
        try:
            _stop_process(process)
            _active_process = None
        finally:
            if cleanup_mask is not None:
                signal.pthread_sigmask(signal.SIG_SETMASK, cleanup_mask)
            else:
                for signum, handler in previous_handlers.items():
                    signal.signal(signum, handler)


def table_rule_boxes(data, width, height):
    """Find long, thin axis-aligned rules without treating solid fills as rules.

    Work from a threshold mask of a temporary RGB copy. Content, source files
    and OCR words are never matched against fixture-specific coordinates/text.
    """
    if width <= 0 or height <= 0 or len(data) != width * height:
        return []
    thickness = max(3, min(20, round(min(width, height) * 0.015)))
    horizontal = re.compile(b"\x00{" + str(max(80, math.ceil(width * 0.35))).encode() + b",}")
    vertical = re.compile(b"\x00{" + str(max(80, math.ceil(height * 0.35))).encode() + b",}")
    rows, columns = [], []
    for y in range(height):
        runs = [(match.start(), match.end()) for match in horizontal.finditer(data[y * width:(y + 1) * width])]
        if runs:
            rows.append((y, runs))
    for x in range(width):
        runs = [(match.start(), match.end()) for match in vertical.finditer(data[x::width])]
        if runs:
            columns.append((x, runs))
    rules = []
    for candidates, horizontal_axis in ((rows, True), (columns, False)):
        first = 0
        while first < len(candidates):
            last = first + 1
            while last < len(candidates) and candidates[last][0] == candidates[last - 1][0] + 1:
                last += 1
            # A dark banner/photo region is not a table rule. Keep thick bands.
            if candidates[last - 1][0] - candidates[first][0] + 1 <= thickness:
                for position, runs in candidates[first:last]:
                    for start, end in runs:
                        if horizontal_axis:
                            rules.append(((horizontal_axis, candidates[first][0]), (max(0, start - 1), max(0, position - 1), min(width - 1, end), min(height - 1, position + 1))))
                        else:
                            rules.append(((horizontal_axis, candidates[first][0]), (max(0, position - 1), max(0, start - 1), min(width - 1, position + 1), min(height - 1, end))))
            first = last
    # An isolated long glyph/underline is not enough evidence of a grid.
    # Retain only rule bands supported by at least two crossing rule bands;
    # pruning to a stable set also preserves incomplete L/cross-shaped marks.
    groups = {}
    for key, box in rules:
        groups.setdefault(key, []).append(box)
    neighbors = {key: set() for key in groups}
    horizontal_keys = [key for key in groups if key[0]]
    vertical_keys = [key for key in groups if not key[0]]
    for horizontal_key in horizontal_keys:
        for vertical_key in vertical_keys:
            crosses = any(
                left <= other_right and other_left <= right
                and top <= other_bottom and other_top <= bottom
                for left, top, right, bottom in groups[horizontal_key]
                for other_left, other_top, other_right, other_bottom in groups[vertical_key]
            )
            if crosses:
                neighbors[horizontal_key].add(vertical_key)
                neighbors[vertical_key].add(horizontal_key)
    active = set(groups)
    while active:
        supported = {key for key in active if len(neighbors[key] & active) >= 2}
        if supported == active:
            break
        active = supported
    return [box for key in active for box in groups[key]]


def remove_table_rules(image):
    """Remove detected ruling only from the private normalized OCR image."""
    width, height = image.size
    with image.convert("L") as grayscale:
        with grayscale.point(lambda value: 0 if value < 160 else 255) as mask:
            boxes = table_rule_boxes(mask.tobytes(), width, height)
    if boxes:
        from PIL import ImageDraw

        draw = ImageDraw.Draw(image)
        for box in boxes:
            draw.rectangle(box, fill="white")


class Backend:
    def __init__(self, check_tools=False):
        missing = []
        try:
            from PIL import Image, ImageOps, features

            self.image = Image
            self.image_ops = ImageOps
            if check_tools and not features.check("webp"):
                missing.append("Pillow WebP")
        except ImportError:
            missing.append("Pillow")
        self.commands = {}
        for command in ("pdfinfo", "pdftotext", "pdftoppm", "tesseract"):
            executable = shutil.which(command)
            if executable is None:
                missing.append(command)
            else:
                self.commands[command] = executable
        if missing:
            raise ExtractionError("缺少文字提取依赖：" + "、".join(missing), 69)
        if check_tools:
            for command in ("pdfinfo", "pdftotext", "pdftoppm"):
                run_command(
                    [self.commands[command], "-v"],
                    command + "无法运行，请检查Poppler安装",
                    timeout=20,
                    status=69,
                )
        output, diagnostics = run_command(
            [self.commands["tesseract"], "--list-langs"],
            "Tesseract无法读取语言包，请检查本地OCR环境",
            timeout=20,
            status=69,
        )
        available = {line.strip() for line in (output + "\n" + diagnostics).splitlines()}
        missing_languages = [name for name in LANGUAGES if name not in available]
        if missing_languages:
            raise ExtractionError(
                "缺少Tesseract语言包：" + "、".join(missing_languages), 69
            )

    def prepare_image(self, source, target):
        """Check dimensions before decoding; normalize orientation and transparency."""
        image_module = self.image
        image_module.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", image_module.DecompressionBombWarning)
                with image_module.open(source) as image:
                    width, height = image.size
                    if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
                        raise ExtractionError("图片无法读取或分辨率超过4000万像素")
                    normalized = self.image_ops.exif_transpose(image)
                    try:
                        if normalized.mode in ("RGBA", "LA") or "transparency" in normalized.info:
                            rgba = normalized.convert("RGBA")
                            try:
                                background = image_module.new("RGB", rgba.size, "white")
                                try:
                                    background.paste(rgba, mask=rgba.getchannel("A"))
                                    remove_table_rules(background)
                                    background.save(target, "PNG")
                                finally:
                                    background.close()
                            finally:
                                rgba.close()
                        else:
                            rgb = normalized.convert("RGB")
                            try:
                                remove_table_rules(rgb)
                                rgb.save(target, "PNG")
                            finally:
                                rgb.close()
                    finally:
                        normalized.close()
        except (ExtractionError, ExtractionCancelled):
            raise
        except Exception:
            raise ExtractionError("图片无法读取或分辨率超过4000万像素") from None

    def recognize(self, source, directory):
        normalized = directory / "ocr-input.png"
        self.prepare_image(source, normalized)
        tsv, _ = run_command(
            [
                self.commands["tesseract"],
                str(normalized),
                "stdout",
                "-l",
                "+".join(LANGUAGES),
                "--psm",
                "3",
                "tsv",
            ],
            "图片文字识别失败，请检查图片是否清晰",
            timeout=180,
        )
        return text_from_tsv(tsv)

    def pdf_pages(self, source, directory, library_mode):
        information, _ = run_command(
            [self.commands["pdfinfo"], "-enc", "UTF-8", str(source)],
            "PDF无法读取或已加密",
            timeout=30,
        )
        encrypted = re.search(r"^Encrypted:\s*(\S+)", information, re.MULTILINE)
        count = re.search(r"^Pages:\s*(\d+)\s*$", information, re.MULTILINE)
        if encrypted is None or encrypted.group(1).lower() != "no" or count is None:
            raise ExtractionError("PDF无法读取或已加密")
        page_count = int(count.group(1))
        if page_count < 1:
            raise ExtractionError("PDF无法读取或没有页面")
        if not library_mode and page_count > MAX_PAGES:
            raise ExtractionError("PDF最多支持15页，请拆分后上传")
        for page in range(1, page_count + 1):
            content, _ = run_command(
                [
                    self.commands["pdftotext"],
                    "-f", str(page), "-l", str(page),
                    "-layout", "-enc", "UTF-8", "-nopgbrk",
                    str(source), "-",
                ],
                "PDF文字无法读取，请确认文件完整且未加密",
                timeout=60,
            )
            if len(content.strip()) <= 20:
                prefix = directory / "pdf-page"
                rendered = prefix.with_suffix(".png")
                with contextlib.suppress(FileNotFoundError):
                    rendered.unlink()
                run_command(
                    [
                        self.commands["pdftoppm"],
                        "-f", str(page), "-l", str(page),
                        "-singlefile", "-scale-to", "3000", "-png",
                        str(source), str(prefix),
                    ],
                    "PDF页面无法转换，请确认文件完整且未加密",
                    timeout=120,
                )
                content = self.recognize(rendered, directory)
                rendered.unlink(missing_ok=True)
            yield content.rstrip("\r\n\f") + "\n\n"


def _cjk(character):
    return (
        "\u3400" <= character <= "\u9fff"
        or "\uf900" <= character <= "\ufaff"
        or "\U00020000" <= character <= "\U000323af"
    )


def text_from_tsv(tsv):
    """Join words by geometric row, preserving wide table gaps as tabs.

    Tesseract may put table cells into different blocks. Grouping by its line IDs
    would turn columns into separate paragraphs, so use their vertical overlap.
    """
    words = []
    reader = csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE)
    try:
        if not {"level", "left", "top", "width", "height", "conf", "text"}.issubset(reader.fieldnames or []):
            raise ExtractionError("文字识别结果无法读取，请重试")
        for entry in reader:
            if entry.get("level") != "5":
                continue
            text = (entry.get("text") or "").strip()
            confidence = float(entry["conf"])
            left, top, width, height = (int(entry[key]) for key in ("left", "top", "width", "height"))
            if not text or not math.isfinite(confidence) or confidence < 15 or width <= 0 or height <= 0:
                continue
            # Borders and speckles are frequently returned as isolated punctuation.
            if not any(character.isalnum() for character in text) and confidence < 50:
                continue
            words.append((left, top, width, height, text))
    except (KeyError, TypeError, ValueError, csv.Error):
        raise ExtractionError("文字识别结果无法读取，请重试") from None
    words.sort(key=lambda word: (word[1] + word[3] / 2, word[0]))
    rows = []
    for word in words:
        center = word[1] + word[3] / 2
        best_row = None
        best_distance = float("inf")
        # Only the most recent nearby rows can overlap the current word.
        for row in reversed(rows):
            anchor = row[0]
            row_center = anchor[1] + anchor[3] / 2
            distance = abs(center - row_center)
            if center - row_center > max(anchor[3], word[3]) * 2:
                break
            if distance <= min(anchor[3], word[3]) * 0.45 and distance < best_distance:
                best_row, best_distance = row, distance
        if best_row is None:
            rows.append([word])
        else:
            best_row.append(word)
    lines = []
    for row in rows:
        row.sort(key=lambda word: word[0])
        typical_height = statistics.median(word[3] for word in row)
        parts = [row[0][4]]
        for previous, word in zip(row, row[1:]):
            gap = word[0] - previous[0] - previous[2]
            if gap > max(typical_height * 0.9, 8):
                separator = "\t"
            elif _cjk(previous[4][-1]) and _cjk(word[4][0]):
                separator = ""
            else:
                separator = " "
            parts.extend((separator, word[4]))
        lines.append("".join(parts))
    return "\n".join(lines)


@contextlib.contextmanager
def library_output(destination):
    """Publish only a complete extraction; remove partial output on cancellation."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n",
            prefix=".material-ocr-", suffix=".tmp",
            dir=str(destination.parent), delete=False,
        ) as target:
            temporary = Path(target.name)
            yield target
        os.replace(temporary, destination)
    except (ExtractionError, ExtractionCancelled):
        raise
    except OSError:
        raise ExtractionError("提取文字无法写入资料库文件") from None
    finally:
        if temporary is not None:
            with contextlib.suppress(OSError):
                temporary.unlink()


def main(arguments):
    if arguments == ["--check"]:
        Backend(check_tools=True)
        print(json.dumps({"ok": True, "backend": "portable"}))
        return
    if len(arguments) not in (1, 2):
        raise ExtractionError("请选择资料文件，或使用 --check 检查OCR环境")
    source = Path(arguments[0]).resolve()
    suffix = source.suffix.lower()
    if suffix != ".pdf" and suffix not in SUPPORTED_IMAGES:
        raise ExtractionError("仅支持PDF、PNG、JPG、JPEG和WebP资料")
    if not source.is_file():
        raise ExtractionError("资料文件无法读取")
    destination = Path(arguments[1]).resolve() if len(arguments) == 2 else None
    if destination == source or (
        destination is not None and destination.exists() and os.path.samefile(source, destination)
    ):
        raise ExtractionError("文字输出文件不能覆盖原始资料")
    backend = Backend()
    with tempfile.TemporaryDirectory(prefix="material-ocr-") as temporary:
        directory = Path(temporary).resolve()
        pages = (
            backend.pdf_pages(source, directory, destination is not None)
            if suffix == ".pdf"
            else iter([backend.recognize(source, directory)])
        )
        if destination is not None:
            with library_output(destination) as target:
                for page in pages:
                    target.write(page)
                    target.flush()
        else:
            parts = []
            count = 0
            for page in pages:
                count += len(page)
                if count > MAX_TEXT:
                    raise ExtractionError("文字过多，请拆分资料")
                parts.append(page)
            print(json.dumps({"text": "".join(parts)}, ensure_ascii=False))


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _cancel)
    signal.signal(signal.SIGINT, _cancel)
    try:
        main(sys.argv[1:])
    except ExtractionCancelled:
        _stop_process(_active_process)
        print("文字提取已取消", file=sys.stderr)
        sys.exit(1)
    except ExtractionError as error:
        print(str(error), file=sys.stderr)
        sys.exit(error.status)
    except Exception:
        print("资料文字无法提取，请确认文件完整且未加密", file=sys.stderr)
        sys.exit(1)
