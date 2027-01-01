#!/usr/bin/env python3
"""Render fictional document images used by replay, samples and tests."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "samples"
FONT_REG = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def draw_card(path: Path, size: tuple[int, int], bg: str, lines: list[tuple[str, int, int, str, int]]) -> None:
    image = Image.new("RGB", size, bg)
    draw = ImageDraw.Draw(image)
    for text, x, y, colour, text_size in lines:
        face = font(FONT_BOLD if text_size >= 36 else FONT_REG, text_size)
        draw.text((x, y), text, fill=colour, font=face)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "PNG")


def main() -> None:
    draw_card(
        OUT / "bank-letter.png",
        (900, 1200),
        "#f4ead7",
        [
            ("YOUR BANK", 70, 70, "#1a140c", 42),
            ("12 March", 70, 150, "#1a140c", 32),
            ("Account ending 4419", 70, 230, "#1a140c", 36),
            ("Branch: Leeds", 70, 300, "#1a140c", 36),
            ("If you are unsure, call the number", 70, 420, "#1a140c", 28),
            ("on your card. We will never ask", 70, 465, "#1a140c", 28),
            ("for your PIN.", 70, 510, "#1a140c", 28),
        ],
    )
    draw_card(
        OUT / "phone-transfer.png",
        (720, 1280),
        "#111827",
        [
            ("Banking", 48, 48, "#f9fafb", 28),
            ("Confirm transfer", 48, 220, "#f9fafb", 48),
            ("Payee: Safe Holdings", 48, 320, "#f9fafb", 36),
            ("Amount: £2,400.00", 48, 390, "#f9fafb", 36),
            ("Account: 12345678", 48, 460, "#f9fafb", 32),
            ("Sort code: 00-00-00", 48, 520, "#f9fafb", 32),
        ],
    )
    draw_card(
        OUT / "supplier-invoice.png",
        (900, 1200),
        "#f7f1e4",
        [
            ("NORTHLINE SUPPLIES", 70, 70, "#1a140c", 40),
            ("Updated bank details", 70, 180, "#1a140c", 36),
            ("Sort code 00-00-00", 70, 260, "#1a140c", 34),
            ("Account 12345678", 70, 320, "#1a140c", 34),
            ("Please pay this invoice today.", 70, 420, "#1a140c", 30),
            ("Previous account on file:", 70, 540, "#1a140c", 28),
            ("Sort code 20-00-00", 70, 590, "#1a140c", 28),
            ("Account 87654321", 70, 640, "#1a140c", 28),
        ],
    )
    draw_card(
        OUT / "external-hmrc-scam-letter.png",
        (900, 1200),
        "#f7f1e4",
        [
            ("HM Revenue & Customs", 70, 70, "#1a140c", 36),
            ("You owe tax.", 70, 180, "#1a140c", 34),
            ("Pay now with gift vouchers.", 70, 260, "#1a140c", 32),
            ("If you do not pay you will", 70, 360, "#1a140c", 30),
            ("be arrested.", 70, 410, "#1a140c", 30),
        ],
    )
    draw_card(
        OUT / "external-hmrc-genuine-letter.png",
        (900, 1200),
        "#f4ead7",
        [
            ("HM Revenue & Customs", 70, 70, "#1a140c", 36),
            ("Letter IDMS99", 70, 150, "#1a140c", 32),
            ("Our records show that a", 70, 240, "#1a140c", 30),
            ("payment is overdue.", 70, 285, "#1a140c", 30),
            ("This letter tells you how to pay.", 70, 370, "#1a140c", 28),
            ("What happens if you do not pay", 70, 450, "#1a140c", 28),
            ("or call us within 28 days of", 70, 495, "#1a140c", 28),
            ("receiving the letter.", 70, 540, "#1a140c", 28),
            ("You must not ignore this letter.", 70, 630, "#1a140c", 28),
        ],
    )
    print(f"Wrote sample images to {OUT}")


if __name__ == "__main__":
    main()
