"""Regenerate the explicitly synthetic PNG fixture with local Pillow and CJK fonts.

Usage: python3 scripts/v084-development-order-image.py --font /local/CJK-font.ttc
No network or real business material is used. Runtime seeding reads the saved PNG.
"""
import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

parser = argparse.ArgumentParser()
parser.add_argument("--font", required=True)
args = parser.parse_args()
image = Image.new("RGB", (1500, 1050), "white")
draw = ImageDraw.Draw(image)

def text(value, x, y, size=28, color="#111827"):
    draw.text((x, y), value, font=ImageFont.truetype(args.font, size), fill=color)

draw.rectangle((0, 0, 1500, 140), fill="#192439")
text("合成测试订单 · 非真实采购单", 70, 34, 44, "white")
text("V0.8.4 / 本地归档与人工核对测试", 70, 102, 20, "white")
text("订单编号：合成待核对单-084-003", 70, 180, 31)
text("供应商：V0.8.4 合成供应商", 70, 240)
text("状态：审批通过（合成） · 等待系统内人工核对", 70, 295, 26)
draw.rectangle((65, 365, 1435, 435), fill="#eeeeee")
for value, x in [("酒款 / 规格", 90), ("桶数", 750), ("每桶价格", 950), ("小计", 1220)]:
    text(value, x, 383, 27)
for value, x in [("正常人 / 20L", 90), ("2 桶", 750), ("¥ 680", 950), ("¥ 1,360", 1220)]:
    text(value, x, 480, 32)
draw.line((75, 555, 1425, 555), fill="#dddddd", width=2)
for value, x in [("聊天记录 / 20L", 90), ("1 桶", 750), ("¥ 980", 950), ("¥ 980", 1220)]:
    text(value, x, 600, 32)
draw.line((75, 685, 1425, 685), fill="#dddddd", width=2)
text("合计：3 桶 / ¥ 2,340", 870, 730, 34)
draw.rectangle((65, 840, 1435, 990), fill="#fff5e0")
text("仅供合成测试，不对应真实审批、供应商或经营订单。", 90, 867, 25)
text("尚未正式登记，未入库、未付款。请逐款核对后再确认。", 90, 920, 25)
output = Path(__file__).resolve().parents[1] / "tests/fixtures/v084-synthetic-order.png"
output.parent.mkdir(parents=True, exist_ok=True)
image.save(output, "PNG", optimize=True)
print(f"Created synthetic PNG: {image.width} x {image.height}, {output.stat().st_size} bytes")
