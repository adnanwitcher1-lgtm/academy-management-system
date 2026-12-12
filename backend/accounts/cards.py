"""ID cards with a QR code: hand-made cards (CRUD) and the print-ready PDF for students, teachers and custom cards."""

from io import BytesIO

from django.http import HttpResponse
from PIL import Image as PILImage
from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas
from rest_framework import generics
from rest_framework.response import Response
from rest_framework.views import APIView

from config.pdf_common import ACADEMY_NAME, ADDRESS, LOGO

LOGO_ROUND = LOGO.with_name("keen-logo-round.png")

from .models import CustomCard, StudentRoster, TeacherProfile
from .permissions import IsAdmin
from .serializers import CustomCardSerializer

TEAL = colors.HexColor("#0A8F94")
SOFT = colors.HexColor("#E3FAFB")
INK = colors.HexColor("#1C2530")
MUTED = colors.HexColor("#3B4A5A")
LINE = colors.HexColor("#D9E2EC")

CARD_W, CARD_H = 85.6 * mm, 54 * mm
COLS, ROWS = 2, 5
GAP_X, GAP_Y = 5 * mm, 2.5 * mm


class CustomCardListCreateView(generics.ListCreateAPIView):
    queryset = CustomCard.objects.all()
    serializer_class = CustomCardSerializer
    permission_classes = [IsAdmin]
    pagination_class = None


class CustomCardDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = CustomCard.objects.all()
    serializer_class = CustomCardSerializer
    permission_classes = [IsAdmin]


def title_case(text):
    return " ".join(w[:1].upper() + w[1:].lower() for w in (text or "").split())


def _initials(name):
    return "".join(w[0] for w in (name or "?").split()[:2]).upper()


def _photo_reader(field, ratio):
    """The picture cropped to the box ratio (width / height) so it always fills the frame."""
    if not field:
        return None
    try:
        with PILImage.open(field.path) as img:
            img = img.convert("RGB")
            w, h = img.size
            if w / h > ratio:  # too wide: trim the sides
                nw = int(h * ratio)
                left = (w - nw) // 2
                img = img.crop((left, 0, left + nw, h))
            else:  # too tall: trim the bottom, keep the face near the top
                nh = int(w / ratio)
                top = int((h - nh) * 0.2)
                img = img.crop((0, top, w, top + nh))
            img.thumbnail((500, 700))
            buf = BytesIO()
            img.save(buf, "JPEG", quality=88)
            buf.seek(0)
            return ImageReader(buf)
    except (OSError, ValueError):
        return None


def _qr(c, token, x, y, size):
    widget = QrCodeWidget("KEEN:" + token, barLevel="M", barBorder=0)
    x0, y0, x1, y1 = widget.getBounds()
    d = Drawing(size, size, transform=[size / (x1 - x0), 0, 0, size / (y1 - y0), 0, 0])
    d.add(widget)
    renderPDF.draw(d, c, x, y)


def _fit_line(c, text, font, max_width, size, min_size=3.4):
    while size > min_size and stringWidth(text, font, size) > max_width:
        size -= 0.1
    return size


def _wrapped(c, text, font, size, x, y, width, max_lines=2, leading=None):
    leading = leading or size + 1.4
    lines = simpleSplit(text, font, size, width)[:max_lines]
    for line in lines:
        c.drawString(x, y, line)
        y -= leading
    return y


def draw_card(c, x, y, card):
    """Draw one card with its lower-left corner at (x, y). `card` is a dict from _card_dict()."""
    c.saveState()
    c.setLineWidth(0.3 * mm)
    c.setStrokeColor(TEAL)
    c.setFillColor(colors.white)
    c.roundRect(x, y, CARD_W, CARD_H, 3 * mm, stroke=1, fill=1)
    clip = c.beginPath()
    clip.roundRect(x, y, CARD_W, CARD_H, 3 * mm)
    c.clipPath(clip, stroke=0, fill=0)

    # header: round logo + academy name, together in the middle
    head_h = 12 * mm
    c.setFillColor(TEAL)
    c.rect(x, y + CARD_H - head_h, CARD_W, head_h, stroke=0, fill=1)
    logo_d, gap = 10 * mm, 2.5 * mm
    c.setFont("Helvetica-Bold", 10)
    text_w = stringWidth(ACADEMY_NAME, "Helvetica-Bold", 10)
    left = x + (CARD_W - (logo_d + gap + text_w)) / 2
    if LOGO_ROUND.exists():
        c.drawImage(str(LOGO_ROUND), left, y + CARD_H - head_h / 2 - logo_d / 2, logo_d, logo_d, mask="auto")
    c.setFillColor(colors.white)
    c.drawString(left + logo_d + gap, y + CARD_H - head_h / 2 - 1.3 * mm, ACADEMY_NAME)

    # footer line + address line above it
    foot_h = 4.6 * mm
    c.setFillColor(SOFT)
    c.rect(x, y, CARD_W, foot_h, stroke=0, fill=1)
    c.setFillColor(colors.HexColor("#0A6F73"))
    c.setFont("Helvetica-Bold", 5.6)
    c.drawCentredString(x + CARD_W / 2, y + 1.5 * mm, "Scan this card at the gate to mark attendance")
    size = _fit_line(c, ADDRESS, "Helvetica", CARD_W - 5 * mm, 5.6)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", size)
    c.drawCentredString(x + CARD_W / 2, y + foot_h + 1.3 * mm, ADDRESS)
    c.setStrokeColor(LINE)
    c.setLineWidth(0.2 * mm)
    c.line(x + 3 * mm, y + foot_h + 3.6 * mm, x + CARD_W - 3 * mm, y + foot_h + 3.6 * mm)

    # photo (always fills its frame)
    px, pw, ph = x + 2.8 * mm, 21 * mm, 26 * mm
    py = y + foot_h + 4.4 * mm + (CARD_H - head_h - foot_h - 4.4 * mm - ph) / 2
    c.setFillColor(colors.HexColor("#EEF2F6"))
    c.setStrokeColor(LINE)
    c.roundRect(px, py, pw, ph, 1.5 * mm, stroke=1, fill=1)
    reader = _photo_reader(card["photo"], pw / ph)
    if reader:
        p = c.beginPath()
        p.roundRect(px, py, pw, ph, 1.5 * mm)
        c.saveState()
        c.clipPath(p, stroke=0, fill=0)
        c.drawImage(reader, px, py, pw, ph)
        c.restoreState()
    else:
        c.setFillColor(colors.HexColor("#94A3B8"))
        c.setFont("Helvetica-Bold", 16)
        c.drawCentredString(px + pw / 2, py + ph / 2 - 2 * mm, _initials(card["name"]))

    # text
    tx = px + pw + 3 * mm
    qr_size = 22 * mm
    qx = x + CARD_W - qr_size - 2.8 * mm
    tw = qx - tx - 1.5 * mm
    ty = py + ph - 3 * mm
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 9.5)
    ty = _wrapped(c, title_case(card["name"]), "Helvetica-Bold", 9.5, tx, ty, tw, 2, 10.5)
    ty -= 0.8 * mm
    for text, bold in card["lines"]:
        if not text:
            continue
        if ty < py + 1.5 * mm:  # no room left on a crowded card
            break
        c.setFillColor(INK if bold else MUTED)
        font = "Helvetica-Bold" if bold else "Helvetica"
        c.setFont(font, 6.8)
        ty = _wrapped(c, text, font, 6.8, tx, ty, tw, 2, 8.4)

    _qr(c, card["token"], qx, py + (ph - qr_size) / 2, qr_size)
    c.restoreState()


def _student_card(r):
    label = str(r.school_class) if r.school_class_id else r.class_name
    return {
        "name": r.full_name, "photo": r.photo, "token": r.qr_token,
        "lines": [
            (f"S/D of {title_case(r.father_name)}" if r.father_name else "", False),
            (f"Class: {label}" if label else "", False),
            (f"Roll no: {r.roll_no}", True),
        ],
    }


def _teacher_card(t):
    name = t.user.get_full_name() or t.user.username
    return {
        "name": name, "photo": t.photo, "token": t.qr_token,
        "lines": [
            (t.designation or "Teacher", True),
            (t.subject_specialization, False),
            (f"ID: T-{t.id:03d}", False),
        ],
    }


def _extra_text(row):
    label, value = (row.get("label") or "").strip(), (row.get("value") or "").strip()
    return f"{label}: {value}" if label and value else (value or label)


def _custom_card(k):
    if k.kind == "student":
        lines = [
            (f"S/D of {title_case(k.father_name)}" if k.father_name else "", False),
            (f"Class: {k.class_label}" if k.class_label else "", False),
            (f"Roll no: {k.id_number}" if k.id_number else "", True),
        ]
    else:
        lines = [(k.designation, True), (k.detail, False), (f"ID: {k.id_number}" if k.id_number else "", False)]
    return {
        "name": k.name, "photo": k.photo, "token": k.qr_token,
        "lines": lines + [(_extra_text(row), False) for row in (k.extra or [])],
    }


def _ids(raw):
    return [int(x) for x in str(raw or "").split(",") if x.strip().isdigit()]


def _by_id(qs, ids):
    wanted = {obj.pk: obj for obj in qs.filter(pk__in=ids)}
    return [wanted[i] for i in ids if i in wanted]


class CardsPdfView(APIView):
    """GET ?student=1,2&teacher=3&custom=4 -> one PDF, 10 cards to an A4 page, ready to print and cut."""

    permission_classes = [IsAdmin]

    def get(self, request):
        q = request.query_params
        cards = []
        cards += [_student_card(r) for r in _by_id(StudentRoster.objects.select_related("school_class"), _ids(q.get("student")))]
        cards += [_teacher_card(t) for t in _by_id(TeacherProfile.objects.select_related("user"), _ids(q.get("teacher")))]
        cards += [_custom_card(k) for k in _by_id(CustomCard.objects.all(), _ids(q.get("custom")))]
        if not cards:
            return Response({"detail": "Pick at least one card."}, status=400)

        buf = BytesIO()
        c = canvas.Canvas(buf, pagesize=(210 * mm, 297 * mm))
        c.setTitle("ID cards")
        left = (210 * mm - (COLS * CARD_W + (COLS - 1) * GAP_X)) / 2
        top = 297 * mm - (297 * mm - (ROWS * CARD_H + (ROWS - 1) * GAP_Y)) / 2
        per_page = COLS * ROWS
        for i, card in enumerate(cards):
            slot = i % per_page
            if i and slot == 0:
                c.showPage()
            col, row = slot % COLS, slot // COLS
            draw_card(c, left + col * (CARD_W + GAP_X), top - (row + 1) * CARD_H - row * GAP_Y, card)
        c.save()
        name = "id-card.pdf" if len(cards) == 1 else "id-cards.pdf"
        response = HttpResponse(buf.getvalue(), content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="{name}"'
        return response
