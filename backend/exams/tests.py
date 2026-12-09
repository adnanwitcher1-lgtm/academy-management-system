from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.factories import make_admin, make_class, make_student, make_subject, make_teacher

from .models import Exam, Mark


class BulkMarksTests(TestCase):
    def setUp(self):
        self.admin = make_admin()
        self.klass = make_class("10th")
        self.chem = make_subject(self.klass, "Chemistry")
        self.ali = make_student("R001", "Ali Raza", klass=self.klass)
        self.sana = make_student("R002", "Sana Bibi", klass=self.klass)
        self.other = make_student("R003", "Other Class", klass=make_class("9th"))
        self.exam = Exam.objects.create(name="Weekly Test 1", date=date(2026, 10, 21), school_class=self.klass)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def post(self, entries, total=50, **extra):
        body = {"exam": self.exam.id, "subject": self.chem.id, "total_marks": total, "date": "2026-10-21", "entries": entries, **extra}
        return self.api.post("/api/exams/marks/bulk/", body, format="json")

    def test_sheet_lists_the_whole_class_only(self):
        r = self.api.get(f"/api/exams/marks/class-sheet/?exam={self.exam.id}&subject={self.chem.id}")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([s["roll_no"] for s in r.data["students"]], ["R001", "R002"])
        self.assertIsNone(r.data["students"][0]["obtained_marks"])

    def test_whole_class_saved_in_one_go_and_edited_later(self):
        r = self.post([{"student": self.ali.id, "obtained_marks": 41}, {"student": self.sana.id, "obtained_marks": "38.5"}])
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["saved"], 2)
        self.assertEqual(Mark.objects.get(student=self.ali).obtained_marks, Decimal("41"))
        self.assertEqual(Mark.objects.get(student=self.ali).total_marks, Decimal("50"))
        # saving again updates, never duplicates
        self.post([{"student": self.ali.id, "obtained_marks": 45}, {"student": self.sana.id, "obtained_marks": ""}])
        self.assertEqual(Mark.objects.filter(exam=self.exam, subject=self.chem).count(), 2)
        self.assertEqual(Mark.objects.get(student=self.ali).obtained_marks, Decimal("45"))
        self.assertEqual(Mark.objects.get(student=self.sana).obtained_marks, Decimal("38.5"))  # blank leaves it alone
        sheet = self.api.get(f"/api/exams/marks/class-sheet/?exam={self.exam.id}&subject={self.chem.id}").data
        self.assertEqual(sheet["students"][0]["obtained_marks"], 45)
        self.assertEqual(sheet["total_marks"], 50)

    def test_bad_marks_and_wrong_class_are_refused(self):
        self.assertEqual(self.post([{"student": self.ali.id, "obtained_marks": 51}]).status_code, 400)
        self.assertEqual(self.post([{"student": self.ali.id, "obtained_marks": -1}]).status_code, 400)
        self.assertEqual(self.post([{"student": self.other.id, "obtained_marks": 10}]).status_code, 400)
        self.assertEqual(self.post([{"student": self.ali.id, "obtained_marks": ""}]).status_code, 400)
        self.assertFalse(Mark.objects.exists())

    def test_teacher_only_for_own_subject_and_students_never(self):
        teacher = make_teacher("t9")
        mine = APIClient()
        mine.force_authenticate(teacher)
        r = mine.post("/api/exams/marks/bulk/", {"exam": self.exam.id, "subject": self.chem.id, "total_marks": 50, "entries": [{"student": self.ali.id, "obtained_marks": 5}]}, format="json")
        self.assertEqual(r.status_code, 403)
        self.chem.teacher = teacher
        self.chem.save()
        r = mine.post("/api/exams/marks/bulk/", {"exam": self.exam.id, "subject": self.chem.id, "total_marks": 50, "entries": [{"student": self.ali.id, "obtained_marks": 5}]}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        pupil = APIClient()
        pupil.force_authenticate(self.ali)
        self.assertEqual(pupil.get(f"/api/exams/marks/class-sheet/?exam={self.exam.id}&subject={self.chem.id}").status_code, 403)
