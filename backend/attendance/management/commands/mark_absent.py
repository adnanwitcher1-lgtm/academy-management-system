from django.core.management.base import BaseCommand

from attendance.timing import run_auto_absent


class Command(BaseCommand):
    help = "Mark students (and teachers, if enabled) with no attendance as absent for finished working days."

    def handle(self, *args, **options):
        n = run_auto_absent(force=True)
        self.stdout.write(f"{n} absent record(s) created.")
