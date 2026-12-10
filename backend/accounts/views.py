from django.contrib.auth import get_user_model
from django.shortcuts import get_object_or_404
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.views import TokenObtainPairView

from .models import CustomCard, StudentRoster, TeacherProfile
from .permissions import IsAdmin
from .serializers import (
    MyTokenObtainPairSerializer,
    CreateTeacherSerializer,
    EnrollStudentRosterSerializer,
    StudentSignUpSerializer,
    PendingStudentSerializer,
)

User = get_user_model()


class MyTokenObtainPairView(TokenObtainPairView):
    serializer_class = MyTokenObtainPairSerializer


class CreateTeacherView(generics.CreateAPIView):
    serializer_class = CreateTeacherSerializer
    permission_classes = [IsAdmin]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(
            {
                "username": serializer._generated_username,
                "temporary_password": serializer._generated_password,
                "message": "Teacher account created. Share these credentials securely; "
                           "the teacher must change the password on first login.",
            },
            status=status.HTTP_201_CREATED,
        )


class EnrollStudentRosterView(generics.CreateAPIView):
    queryset = StudentRoster.objects.all()
    serializer_class = EnrollStudentRosterSerializer
    permission_classes = [IsAdmin]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        roster = serializer.save()
        return Response(
            {
                "username": serializer._generated_username,
                "phone_number": roster.phone_number,
                "full_name": roster.full_name,
                "message": "Student account created.",
            },
            status=status.HTTP_201_CREATED,
        )


class StudentRosterListView(generics.ListAPIView):
    queryset = StudentRoster.objects.all().order_by("roll_no")
    serializer_class = EnrollStudentRosterSerializer
    permission_classes = [IsAdmin]


class StudentSignUpView(generics.CreateAPIView):
    serializer_class = StudentSignUpSerializer
    permission_classes = [permissions.AllowAny]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        if serializer._is_pre_enrolled:
            message = "Account created. You can now log in."
        else:
            message = "Signup submitted. An admin needs to approve your account before you can log in."
        return Response(
            {"username": user.username, "pending_approval": not serializer._is_pre_enrolled, "message": message},
            status=status.HTTP_201_CREATED,
        )


class PendingStudentsListView(generics.ListAPIView):
    serializer_class = PendingStudentSerializer
    permission_classes = [IsAdmin]

    def get_queryset(self):
        return User.objects.filter(
            role=User.Role.STUDENT, is_active=False, student_profile__roster_entry__source=StudentRoster.Source.SELF,
        ).select_related("student_profile__roster_entry")


class ApproveStudentView(APIView):
    permission_classes = [IsAdmin]

    def post(self, request, pk):
        user = get_object_or_404(User, pk=pk, role=User.Role.STUDENT)
        user.is_active = True
        user.save(update_fields=["is_active"])
        return Response({"username": user.username, "message": "Student account approved and activated."})


class RejectStudentView(APIView):
    permission_classes = [IsAdmin]

    def post(self, request, pk):
        user = get_object_or_404(User, pk=pk, role=User.Role.STUDENT, is_active=False)
        username = user.username
        roster_entry = user.student_profile.roster_entry if hasattr(user, "student_profile") else None
        user.delete()
        if roster_entry:
            roster_entry.delete()
        return Response({"username": username, "message": "Signup rejected and removed."})


from .serializers import TeacherListSerializer


class TeacherListView(generics.ListAPIView):
    queryset = User.objects.filter(role=User.Role.TEACHER).order_by("username")
    serializer_class = TeacherListSerializer
    permission_classes = [IsAdmin]


from .models import TeacherProfile
from .serializers import TeacherProfileSerializer


class TeacherProfileListView(generics.ListAPIView):
    queryset = TeacherProfile.objects.select_related("user").order_by("user__username")
    serializer_class = TeacherProfileSerializer
    permission_classes = [IsAdmin]


class TeacherProfileDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = TeacherProfile.objects.select_related("user")
    serializer_class = TeacherProfileSerializer
    permission_classes = [IsAdmin]

    def destroy(self, request, *args, **kwargs):
        from academics.models import Subject

        profile = self.get_object()
        user = profile.user
        subjects = Subject.objects.filter(teacher=user)
        if subjects.exists():
            if Subject._meta.get_field("teacher").null:
                subjects.update(teacher=None)
            else:
                return Response(
                    {"detail": "This teacher still has subjects. Assign those subjects to another teacher first, then delete."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        user.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


from rest_framework import generics
from rest_framework.response import Response
from .models import StudentRoster
from .serializers import StudentRosterManageSerializer


class StudentRosterManageListView(generics.ListAPIView):
    queryset = StudentRoster.objects.all().order_by("-id")
    serializer_class = StudentRosterManageSerializer
    permission_classes = [IsAdmin]


class StudentRosterManageDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = StudentRoster.objects.all()
    serializer_class = StudentRosterManageSerializer
    permission_classes = [IsAdmin]

    def destroy(self, request, *args, **kwargs):
        """Delete a student completely: the login account and all their records
        (fees, attendance, results, notifications) go with them."""
        from django.db import transaction

        entry = self.get_object()
        with transaction.atomic():
            profile = getattr(entry, "student_account", None)
            if profile is not None:
                profile.user.delete()  # cascades to the profile, fees, attendance, marks...
            entry.delete()
        return Response(status=204)


class ResetTeacherPasswordView(APIView):
    permission_classes = [IsAdmin]

    def post(self, request, pk):
        import secrets
        from .models import TeacherProfile

        profile = get_object_or_404(TeacherProfile, pk=pk)
        user = profile.user
        temp_password = secrets.token_urlsafe(6)
        user.set_password(temp_password)
        user.must_change_password = True
        user.save(update_fields=["password", "must_change_password"])
        return Response(
            {
                "username": user.username,
                "temporary_password": temp_password,
                "message": "Password reset. Share the new credentials securely; "
                           "the teacher must change the password on first login.",
            },
            status=status.HTTP_200_OK,
        )


class ResetTeacherPasswordView(APIView):
    permission_classes = [IsAdmin]

    def post(self, request, pk):
        import secrets
        from .models import TeacherProfile

        profile = get_object_or_404(TeacherProfile, pk=pk)
        user = profile.user
        temp_password = secrets.token_urlsafe(6)
        user.set_password(temp_password)
        user.must_change_password = True
        user.save(update_fields=["password", "must_change_password"])
        return Response(
            {
                "username": user.username,
                "temporary_password": temp_password,
                "message": "Password reset. Share the new credentials securely; "
                           "the teacher must change the password on first login.",
            },
            status=status.HTTP_200_OK,
        )


# ---------------------------------------------------------------------------
# Record list passwords and student photos (admin only)
# ---------------------------------------------------------------------------
import secrets as _secrets

from rest_framework.parsers import FormParser, MultiPartParser

_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no look-alikes (0/O, 1/l/I)


def _new_password():
    return "".join(_secrets.choice(_PASSWORD_ALPHABET) for _ in range(8))


class ResetStudentPasswordsView(APIView):
    """Give students a new login password and remember it for the record list.

    Body: {"ids": [roster ids]}  or  {"school_class": id}  (blank = every student)
          "only_missing": true (default) skips students whose password is already on file, so nobody who can log
          in today is locked out by accident."""

    permission_classes = [IsAdmin]

    def post(self, request):
        from django.db import transaction

        qs = StudentRoster.objects.select_related("student_account__user", "school_class").filter(is_claimed=True)
        ids = request.data.get("ids")
        if isinstance(ids, list) and ids:
            qs = qs.filter(pk__in=ids)
        elif str(request.data.get("school_class") or "").isdigit():
            qs = qs.filter(school_class_id=int(request.data["school_class"]))
        if request.data.get("only_missing", True):
            qs = qs.filter(login_password="")
        done = []
        with transaction.atomic():
            for roster in qs.order_by("roll_no"):
                account = getattr(roster, "student_account", None)
                if not account:
                    continue
                password = _new_password()
                account.user.set_password(password)
                account.user.must_change_password = False
                account.user.save(update_fields=["password", "must_change_password"])
                roster.login_password = password
                roster.save(update_fields=["login_password"])
                done.append({"id": roster.id, "username": account.user.username, "password": password})
        return Response({"count": len(done), "students": done})


class StudentPhotoView(APIView):
    """POST a picture (multipart field "photo", from an upload or the camera) / DELETE to remove it."""

    permission_classes = [IsAdmin]
    parser_classes = [MultiPartParser, FormParser]
    MAX_BYTES = 3 * 1024 * 1024
    model = StudentRoster

    def post(self, request, pk):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from django.forms import ImageField as FormImageField

        roster = get_object_or_404(self.model, pk=pk)
        upload = request.FILES.get("photo")
        if not upload:
            return Response({"detail": "Choose a picture first."}, status=400)
        if upload.size > self.MAX_BYTES:
            return Response({"detail": "The picture is too big. Use one under 3 MB."}, status=400)
        try:
            FormImageField().clean(upload)  # makes sure it really is an image
        except DjangoValidationError:
            return Response({"detail": "That file is not a picture."}, status=400)
        upload.seek(0)
        if roster.photo:
            roster.photo.delete(save=False)
        roster.photo.save(f"{roster.pk}.jpg" if upload.content_type == "image/jpeg" else upload.name, upload, save=True)
        return Response({"photo_url": roster.photo.url})

    def delete(self, request, pk):
        roster = get_object_or_404(self.model, pk=pk)
        if roster.photo:
            roster.photo.delete(save=True)
        return Response(status=204)


class TeacherPhotoView(StudentPhotoView):
    model = TeacherProfile


class CustomCardPhotoView(StudentPhotoView):
    model = CustomCard
