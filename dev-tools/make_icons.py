"""Generate WA Scheduler icon (Blueticks-style: green badge with calendar glyph).

Calendar glyph: rounded rectangle outline + top binding rings + a small
"selected day" dot inside. Conveys "schedule" universally and reads at
16px because the binding rings + the inner dot give it visual weight.
"""
from PIL import Image, ImageDraw, ImageFont
import os

OUT_DIR = os.path.dirname(os.path.abspath(__file__))


def render_calendar(size: int, badge: str = '#25d366', glyph: str = '#ffffff') -> Image.Image:
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Background badge: a slightly compressed circle (Blueticks-style, looks
    # like a rounded square that fits the Edge toolbar better than a perfect
    # circle at 16px).
    pad = max(1, size // 14)
    # Use rounded square (squircle-ish) instead of pure circle.
    d.rounded_rectangle([pad, pad, size - pad, size - pad],
                        radius=size // 5, fill=badge)

    # Calendar body: rounded rectangle outline
    margin_x = size * 0.22
    margin_top = size * 0.27
    margin_bottom = size * 0.22
    body_left = margin_x
    body_top = margin_top
    body_right = size - margin_x
    body_bottom = size - margin_bottom
    body_w = body_right - body_left
    body_h = body_bottom - body_top
    thick = max(1, size // 16)
    d.rounded_rectangle([body_left, body_top, body_right, body_bottom],
                        radius=size // 18,
                        outline=glyph, width=thick)
    # Filled solid so the inner space is also green (looks heavier).
    # Actually keep it outlined - feels lighter, more "calendar".
    # Top binding rings (the two tabs sticking up).
    ring_w = thick * 1.6
    ring_h = body_h * 0.20
    ring_offset_y = body_top - ring_h * 0.65
    ring_left_cx = body_left + body_w * 0.30
    ring_right_cx = body_left + body_w * 0.70
    d.rounded_rectangle([ring_left_cx - ring_w / 2, ring_offset_y,
                        ring_left_cx + ring_w / 2, ring_offset_y + ring_h],
                       radius=ring_w / 2, fill=glyph)
    d.rounded_rectangle([ring_right_cx - ring_w / 2, ring_offset_y,
                        ring_right_cx + ring_w / 2, ring_offset_y + ring_h],
                       radius=ring_w / 2, fill=glyph)

    # Inner dot: a single filled day, offset slightly upper-left so it reads
    # as "today" or "scheduled". This is the visual anchor at 16px.
    dot_size = max(2, size // 6)
    dot_cx = body_left + body_w * 0.32
    dot_cy = body_top + body_h * 0.50
    d.ellipse([dot_cx - dot_size / 2, dot_cy - dot_size / 2,
               dot_cx + dot_size / 2, dot_cy + dot_size / 2], fill=glyph)
    return img


def grid(designs: dict, size: int = 128, label_h: int = 22) -> Image.Image:
    """Side-by-side comparison on a dark popup-matching background."""
    n = len(designs)
    pad = 14
    w = n * (size + pad) + pad
    h = size + pad * 2 + label_h
    grid_img = Image.new('RGBA', (w, h), (13, 17, 23, 255))
    d = ImageDraw.Draw(grid_img)
    try:
        font = ImageFont.truetype('arial.ttf', 14)
    except OSError:
        font = ImageFont.load_default()
    for i, (label, glyph) in enumerate(designs.items()):
        x = pad + i * (size + pad)
        if label == 'calendar':
            img = render_calendar(size)
        else:
            # plus / clock for reference
            from make_icons_backup import render
            img = render(size, glyph)
        grid_img.alpha_composite(img, (x, pad))
        bbox = d.textbbox((0, 0), label, font=font)
        tw = bbox[2] - bbox[0]
        d.text((x + (size - tw) // 2, size + pad + 4), label,
               fill='#e6edf3', font=font)
    return grid_img


if __name__ == '__main__':
    # Save calendar at all three Edge sizes.
    for s in (16, 48, 128):
        render_calendar(s).save(os.path.join(OUT_DIR, f'icon{s}.png'))

    # Comparison grid so you can review side-by-side with plus / clock.
    # (plus and clock are rendered inline here so we don't need a backup file.)
    def render_plus(size, badge='#25d366', glyph='#ffffff'):
        img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        m = max(2, size // 8)
        d.ellipse([m, m, size - m, size - m], fill=badge)
        cx = cy = size // 2
        arm = size * 0.22
        thick = max(2, size // 12)
        d.rectangle([cx - arm, cy - thick / 2, cx + arm, cy + thick / 2], fill=glyph)
        d.rectangle([cx - thick / 2, cy - arm, cx + thick / 2, cy + arm], fill=glyph)
        return img

    def render_clock(size, badge='#25d366', glyph='#ffffff'):
        img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        m = max(2, size // 8)
        d.ellipse([m, m, size - m, size - m], fill=badge)
        cx = cy = size // 2
        r = size * 0.30
        thick = max(2, size // 14)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=glyph, width=thick)
        d.line([(cx, cy), (cx + r * 0.55, cy - r * 0.30)], fill=glyph, width=thick)
        d.line([(cx, cy), (cx, cy - r * 0.78)], fill=glyph, width=thick)
        return img

    candidates = {
        'calendar': None,        # special: use render_calendar
        'plus': 'plus',
        'clock': 'clock',
    }
    pad = 14
    label_h = 22
    n = len(candidates)
    w = n * (128 + pad) + pad
    h = 128 + pad * 2 + label_h
    grid_img = Image.new('RGBA', (w, h), (13, 17, 23, 255))
    d = ImageDraw.Draw(grid_img)
    try:
        font = ImageFont.truetype('arial.ttf', 14)
    except OSError:
        font = ImageFont.load_default()
    for i, label in enumerate(candidates):
        x = pad + i * (128 + pad)
        if label == 'calendar':
            img = render_calendar(128)
        elif label == 'plus':
            img = render_plus(128)
        else:
            img = render_clock(128)
        grid_img.alpha_composite(img, (x, pad))
        bbox = d.textbbox((0, 0), label, font=font)
        tw = bbox[2] - bbox[0]
        d.text((x + (128 - tw) // 2, 128 + pad + 4), label,
               fill='#e6edf3', font=font)
    grid_img.save(os.path.join(OUT_DIR, '_mockup_grid.png'))
    print('wrote icon16/48/128.png (calendar) + _mockup_grid.png')
