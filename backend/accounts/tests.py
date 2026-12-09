from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from attendance.models import AttendanceEntry
from exams.models import Exam, Mark
from fees.models import FeePayment

from .factories import make_admin, make_class, make_student, make_subject, make_teacher
from .models import StudentRoster


class StudentEnrollmentTests(TestCase):
    def setUp(self):
        self.admin = make_admin()
        self.klass = make_class("9th", fee=2000)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def enrol(self, **extra):
        body = {
            "roll_no": "R100", "full_name": "Hira Fatima", "father_name": "Tariq Mehmood",
            "class_name": "9th", "school_class": self.klass.id, "phone_number": "03001112223",
            "password": "Student@123", **extra,
        }
        return self.api.post("/api/auth/students/roster/enroll/", body, format="json")

    def test_enrol_saves_father_name_and_own_fee(self):
        r = self.enrol(monthly_fee="2800")
        self.assertEqual(r.status_code, 201, r.content)
        roster = StudentRoster.objects.get(roll_no="R100")
        self.assertEqual(roster.father_name, "Tariq Mehmood")
        self.assertEqual(str(roster.monthly_fee), "2800.00")

    def test_fee_can_be_left_empty_to_use_the_class_fee(self):
        self.assertEqual(self.enrol().status_code, 201)
        self.assertIsNone(StudentRoster.objects.get(roll_no="R100").monthly_fee)

    def test_negative_fee_is_refused(self):
        self.assertEqual(self.enrol(monthly_fee="-5").status_code, 400)

    def test_manage_list_and_edit_father_name(self):
        self.enrol()
        roster = StudentRoster.objects.get(roll_no="R100")
        rows = self.api.get("/api/auth/students/manage/").data
        rows = rows["results"] if isinstance(rows, dict) else rows
        self.assertEqual(rows[0]["father_name"], "Tariq Mehmood")
        r = self.api.patch(f"/api/auth/students/manage/{roster.id}/", {"father_name": "Tariq Aziz", "monthly_fee": "3000"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        roster.refresh_from_db()
        self.assertEqual(roster.father_name, "Tariq Aziz")

    def test_login_returns_the_students_real_name(self):
        self.enrol()
        r = APIClient().post("/api/auth/login/", {"username": "r100", "password": "Student@123"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["full_name"], "Hira Fatima")
        me = APIClient()
        me.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["access"])
        profile = me.get("/api/profiles/me/").data
        self.assertEqual(profile["full_name"], "Hira Fatima")
        self.assertEqual(profile["father_name"], "Tariq Mehmood")


class StudentProfileTests(TestCase):
    def setUp(self):
        self.admin = make_admin()
        self.klass = make_class("10th")
        self.ali = make_student("R001", "Ali Raza", father="Raza Khan", klass=self.klass)
        self.sana = make_student("R002", "Sana Bibi", klass=self.klass)
        teacher = make_teacher()
        self.subject = make_subject(self.klass, "Physics", teacher=teacher)
        AttendanceEntry.objects.create(student=self.ali, school_class=self.klass, date=date(2026, 10, 20), status="present")
        AttendanceEntry.objects.create(student=self.ali, school_class=self.klass, date=date(2026, 10, 21), status="late")
        AttendanceEntry.objects.create(student=self.ali, school_class=self.klass, date=date(2026, 10, 22), status="absent")
        FeePayment.objects.create(student=self.ali, amount=2500, due_date=date(2026, 10, 10), month=date(2026, 10, 1), status="paid", paid_on=date(2026, 10, 8), received_by_name="Miss Amna")
        self.exam = Exam.objects.create(name="Mid Term", date=date(2026, 10, 15), school_class=self.klass)
        Mark.objects.create(exam=self.exam, subject=self.subject, student=self.ali, obtained_marks=78, total_marks=100)
        self.roster = StudentRoster.objects.get(roll_no="R001")
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def test_admin_sees_the_whole_record(self):
        r = self.api.get(f"/api/auth/students/{self.roster.id}/overview/")
        self.assertEqual(r.status_code, 200, r.content)
        d = r.data
        self.assertEqual(d["student"]["full_name"], "Ali Raza")
        self.assertEqual(d["student"]["father_name"], "Raza Khan")
        self.assertEqual(d["student"]["phone_number"], "03001234567")
        self.assertEqual(d["attendance"]["summary"]["present"], 1)
        self.assertEqual(d["attendance"]["summary"]["absent"], 1)
        self.assertEqual(d["fees"][0]["received_by_name"], "Miss Amna")
        self.assertEqual(float(d["fee_summary"]["paid"]), 2500.0)
        self.assertEqual(d["results"][0]["rows"][0]["subject"], "Physics")
        self.assertEqual(d["results"][0]["percentage"], 78.0)

    def test_profile_pdf_downloads(self):
        r = self.api.get(f"/api/auth/students/{self.roster.id}/overview/pdf/")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))

    def test_student_sees_only_their_own_profile(self):
        me = APIClient()
        me.force_authenticate(self.ali)
        r = me.get("/api/auth/students/me/overview/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["student"]["roll_no"], "R001")
        self.assertEqual(me.get(f"/api/auth/students/{StudentRoster.objects.get(roll_no='R002').id}/overview/").status_code, 403)
        self.assertEqual(me.get("/api/auth/students/me/overview/pdf/").status_code, 200)

    def test_result_card_pdf_for_admin_and_own_student_only(self):
        url = f"/api/exams/exams/{self.exam.id}/report-card/{self.ali.id}/"
        r = self.api.get(url)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.content.startswith(b"%PDF"))
        mine = APIClient(); mine.force_authenticate(self.ali)
        self.assertEqual(mine.get(url).status_code, 200)
        other = APIClient(); other.force_authenticate(self.sana)
        self.assertEqual(other.get(url).status_code, 403)
        teacher = APIClient(); teacher.force_authenticate(make_teacher("t2", "Miss X"))
        self.assertEqual(teacher.get(url).status_code, 403)


class StudentDeleteTests(TestCase):
    def test_admin_can_delete_student_with_login_and_records(self):
        from rest_framework.test import APIClient
        from fees.models import FeePayment
        from accounts.models import StudentRoster, User
        from accounts.factories import make_admin, make_class, make_student
        from datetime import date

        admin = make_admin()
        klass = make_class("9th")
        student = make_student(roll="D001", klass=klass)
        FeePayment.objects.create(student=student, amount=1000, due_date=date.today())
        roster_id = student.student_profile.roster_entry_id
        client = APIClient()
        client.force_authenticate(admin)
        r = client.delete(f"/api/auth/students/manage/{roster_id}/")
        self.assertEqual(r.status_code, 204)
        self.assertFalse(User.objects.filter(pk=student.pk).exists())
        self.assertFalse(StudentRoster.objects.filter(pk=roster_id).exists())
        self.assertFalse(FeePayment.objects.filter(student_id=student.pk).exists())


class RecordListTests(TestCase):
    """Passwords on the record list, QR tokens and student photos."""

    def setUp(self):
        import tempfile

        from django.test import override_settings

        from accounts.factories import make_admin, make_class, make_student
        from rest_framework.test import APIClient

        self._media = tempfile.TemporaryDirectory()
        self._ov = override_settings(MEDIA_ROOT=self._media.name)
        self._ov.enable()
        self.addCleanup(self._ov.disable)
        self.addCleanup(self._media.cleanup)
        self.admin = make_admin()
        self.klass = make_class("10th")
        self.ali = make_student("R001", "Ali Raza", klass=self.klass)
        self.sana = make_student("R002", "Sana Bibi", klass=self.klass)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def test_every_student_has_a_different_qr_token(self):
        from accounts.models import StudentRoster

        tokens = list(StudentRoster.objects.values_list("qr_token", flat=True))
        self.assertEqual(len(set(tokens)), 2)
        self.assertTrue(all(len(t) >= 12 for t in tokens))

    def test_enrolling_keeps_the_password_for_the_record_list(self):
        r = self.api.post(
            "/api/auth/students/roster/enroll/",
            {"roll_no": "R050", "full_name": "New Kid", "father_name": "Papa", "class_name": "10th",
             "school_class": self.klass.id, "password": "Secret123"},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        rows = self.api.get("/api/auth/students/manage/").data
        rows = rows["results"] if isinstance(rows, dict) else rows
        new = next(x for x in rows if x["roll_no"] == "R050")
        self.assertEqual(new["login_password"], "Secret123")
        self.assertEqual(new["username"], "r050")
        self.assertEqual(new["class_label"], "10th")
        self.assertTrue(new["qr_token"])

    def test_changing_a_password_updates_the_list_and_the_login(self):
        roster = self.ali.student_profile.roster_entry
        self.api.patch(f"/api/auth/students/manage/{roster.id}/", {"password": "Another123"}, format="json")
        roster.refresh_from_db()
        self.ali.refresh_from_db()
        self.assertEqual(roster.login_password, "Another123")
        self.assertTrue(self.ali.check_password("Another123"))

    def test_reset_only_touches_students_without_a_stored_password(self):
        roster = self.ali.student_profile.roster_entry
        roster.login_password = "Keep1234"
        roster.save()
        r = self.api.post("/api/auth/students/manage/reset-passwords/", {"school_class": self.klass.id}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["count"], 1)
        self.assertEqual(r.data["students"][0]["username"], "r002")
        pw = r.data["students"][0]["password"]
        self.assertEqual(len(pw), 8)
        self.sana.refresh_from_db()
        self.assertTrue(self.sana.check_password(pw))
        self.ali.refresh_from_db()
        self.assertTrue(self.ali.check_password("Pass12345!"))  # untouched

    def test_students_cannot_see_passwords_or_reset_them(self):
        from rest_framework.test import APIClient

        pupil = APIClient()
        pupil.force_authenticate(self.ali)
        self.assertEqual(pupil.get("/api/auth/students/manage/").status_code, 403)
        self.assertEqual(pupil.post("/api/auth/students/manage/reset-passwords/", {}, format="json").status_code, 403)

    def test_photo_upload_replace_and_delete(self):
        from io import BytesIO

        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image

        buf = BytesIO()
        Image.new("RGB", (40, 40), "red").save(buf, "JPEG")
        roster = self.ali.student_profile.roster_entry
        url = f"/api/auth/students/manage/{roster.id}/photo/"
        r = self.api.post(url, {"photo": SimpleUploadedFile("cam.jpg", buf.getvalue(), content_type="image/jpeg")}, format="multipart")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.data["photo_url"].startswith("/media/student_photos/"))
        bad = self.api.post(url, {"photo": SimpleUploadedFile("x.jpg", b"not an image", content_type="image/jpeg")}, format="multipart")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.api.delete(url).status_code, 204)
        roster.refresh_from_db()
        self.assertFalse(roster.photo)
