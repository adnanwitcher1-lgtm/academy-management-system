from decimal import Decimal, InvalidOperation

from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import viewsets, permissions
from rest_framework.decorators import action
from rest_framework.response import Response
from academics.models import Subject
from accounts.models import StudentProfile
from accounts.permissions import IsAdmin, IsTeacher
from .models import Exam, Mark
from .pdf import result_card_response
from .serializers import ExamSerializer, MarkSerializer


class ExamViewSet(viewsets.ModelViewSet):
    queryset = Exam.objects.select_related("school_class").all()
    serializer_class = ExamSerializer

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [permissions.IsAuthenticated()]
        return [IsAdmin()]

    @action(detail=True, methods=["get"], url_path=r"report-card/(?P<student_id>\d+)", permission_classes=[permissions.IsAuthenticated])
    def report_card(self, request, pk=None, student_id=None):
        """Result card PDF. Admin can download any student's; a student only their own."""
        user = request.user
        if user.role == "student" and str(user.id) != str(student_id):
            return Response({"detail": "You can only download your own result card."}, status=403)
        if user.role not in ("admin", "student"):
            return Response({"detail": "Not allowed."}, status=403)
        exam = self.get_object()
        student = get_user_model().objects.filter(pk=student_id, role="student").first()
        if not student:
            return Response({"detail": "Student not found."}, status=404)
        return result_card_response(exam, student)

    @action(detail=True, methods=["get"], permission_classes=[IsAdmin])
    def results(self, request, pk=None):
        exam = self.get_object()
        marks = (
            Mark.objects.select_related("subject", "student")
            .filter(exam=exam)
            .order_by("student__first_name", "student__username", "subject__name")
        )
        profiles = {
            p.user_id: p
            for p in StudentProfile.objects.select_related("roster_entry").filter(
                user_id__in=[m.student_id for m in marks]
            )
        }
        by_student = {}
        for m in marks:
            sid = m.student_id
            if sid not in by_student:
                profile = profiles.get(sid)
                by_student[sid] = {
                    "student_id": sid,
                    "student_name": (
                        getattr(getattr(profile, "roster_entry", None), "full_name", "")
                        or m.student.get_full_name()
                        or m.student.username
                    ),
                    "roll_no": getattr(getattr(profile, "roster_entry", None), "roll_no", None),
                    "rows": [],
                    "obtained_total": 0.0,
                    "total_total": 0.0,
                }
            entry = by_student[sid]
            entry["rows"].append({
                "subject_name": m.subject.name,
                "date": m.date.isoformat() if m.date else None, "obtained_marks": float(m.obtained_marks),
                "total_marks": float(m.total_marks),
            })
            entry["obtained_total"] += float(m.obtained_marks)
            entry["total_total"] += float(m.total_marks)

        results = []
        for entry in by_student.values():
            entry["percentage"] = (
                round(entry["obtained_total"] / entry["total_total"] * 100, 2)
                if entry["total_total"] else 0
            )
            results.append(entry)
        results.sort(key=lambda r: r["student_name"])
        return Response(results)


class MarkViewSet(viewsets.ModelViewSet):
    serializer_class = MarkSerializer

    def get_permissions(self):
        if self.request.method in permissions.SAFE_METHODS:
            return [permissions.IsAuthenticated()]
        if getattr(self.request.user, "role", None) == "admin":
            return [permissions.IsAuthenticated()]
        return [IsTeacher()]

    def get_queryset(self):
        user = self.request.user
        qs = Mark.objects.select_related("subject", "student", "exam")
        if user.role == "student":
            return qs.filter(student=user)
        if user.role == "teacher":
            return qs.filter(subject__teacher=user)
        return qs  # admin sees everything


    # ---- whole class at once -------------------------------------------------

    def _class_subject(self, request, exam_id, subject_id):
        """(exam, subject, error response). Teachers may only use their own subjects."""
        if request.user.role not in ("admin", "teacher"):
            return None, None, Response({"detail": "Not allowed."}, status=403)
        exam = Exam.objects.filter(pk=exam_id).first() if str(exam_id or "").isdigit() else None
        subject = (
            Subject.objects.select_related("school_class").filter(pk=subject_id).first()
            if str(subject_id or "").isdigit() else None
        )
        if not exam or not subject:
            return None, None, Response({"detail": "Pick an exam and a subject."}, status=400)
        if request.user.role == "teacher" and subject.teacher_id != request.user.id:
            return None, None, Response({"detail": "You can only enter marks for subjects assigned to you."}, status=403)
        return exam, subject, None

    @action(detail=False, methods=["get"], url_path="class-sheet")
    def class_sheet(self, request):
        """Every student of the subject's class with the mark they already have for this exam."""
        exam, subject, err = self._class_subject(request, request.query_params.get("exam"), request.query_params.get("subject"))
        if err:
            return err
        profiles = (
            StudentProfile.objects.select_related("user", "roster_entry")
            .filter(roster_entry__school_class_id=subject.school_class_id, roster_entry__is_claimed=True)
            .order_by("roster_entry__roll_no")
        ) if subject.school_class_id else []
        existing = {m.student_id: m for m in Mark.objects.filter(exam=exam, subject=subject)}
        first = next(iter(existing.values()), None)
        return Response({
            "exam": exam.id, "subject": subject.id,
            "class_label": str(subject.school_class) if subject.school_class_id else "",
            "total_marks": float(first.total_marks) if first else 100,
            "date": first.date.isoformat() if first and first.date else (exam.date.isoformat() if exam.date else ""),
            "students": [
                {
                    "student": p.user_id,
                    "roll_no": p.roster_entry.roll_no,
                    "name": p.roster_entry.full_name or p.user.get_full_name() or p.user.username,
                    "father_name": p.roster_entry.father_name,
                    "mark_id": existing[p.user_id].id if p.user_id in existing else None,
                    "obtained_marks": float(existing[p.user_id].obtained_marks) if p.user_id in existing else None,
                }
                for p in profiles
            ],
        })

    @action(detail=False, methods=["post"], url_path="bulk")
    def bulk(self, request):
        """Save the marks of many students for one exam and subject in one go.

        Body: {exam, subject, total_marks, date, entries: [{student, obtained_marks}]}.
        An entry with an empty mark is left alone (nothing is created or erased)."""
        exam, subject, err = self._class_subject(request, request.data.get("exam"), request.data.get("subject"))
        if err:
            return err
        try:
            total = Decimal(str(request.data.get("total_marks")))
        except (InvalidOperation, TypeError):
            return Response({"detail": "Enter the total marks."}, status=400)
        if total <= 0:
            return Response({"detail": "Total marks must be more than zero."}, status=400)
        day = request.data.get("date") or None
        entries = request.data.get("entries")
        if not isinstance(entries, list) or not entries:
            return Response({"detail": "There are no marks to save."}, status=400)

        allowed = set(
            StudentProfile.objects.filter(
                roster_entry__school_class_id=subject.school_class_id, roster_entry__is_claimed=True
            ).values_list("user_id", flat=True)
        ) if subject.school_class_id else set()
        cleaned, problems = [], []
        for row in entries:
            sid = row.get("student") if isinstance(row, dict) else None
            raw = row.get("obtained_marks") if isinstance(row, dict) else None
            if raw in (None, ""):
                continue
            if sid not in allowed:
                return Response({"detail": "One of the students is not in this subject's class."}, status=400)
            try:
                value = Decimal(str(raw))
            except InvalidOperation:
                problems.append(f"student {sid}: not a number")
                continue
            if value < 0 or value > total:
                problems.append(f"student {sid}: marks must be between 0 and {total:g}")
                continue
            cleaned.append((sid, value))
        if problems:
            return Response({"detail": "Fix these first: " + "; ".join(problems[:5])}, status=400)
        if not cleaned:
            return Response({"detail": "Type at least one student's marks."}, status=400)

        with transaction.atomic():
            for sid, value in cleaned:
                Mark.objects.update_or_create(
                    exam=exam, subject=subject, student_id=sid,
                    defaults={"obtained_marks": value, "total_marks": total, "date": day, "entered_by": request.user},
                )
        return Response({"saved": len(cleaned), "skipped": len(entries) - len(cleaned)})
