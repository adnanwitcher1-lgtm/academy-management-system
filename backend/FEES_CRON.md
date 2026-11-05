# Monthly challans — automatic on the 1st

Challans are also created the first time anyone opens the app in a new month, but a cron job
makes sure it happens at the start of the 1st even if nobody logs in.

    crontab -e
    5 0 1 * * cd /var/www/keen-academy/backend && /var/www/keen-academy/venv/bin/python manage.py generate_monthly_challans >> /var/log/keen-challans.log 2>&1

Adjust the two paths to your server. Safe to run again: it only fills gaps, never duplicates.
Run for a specific month by hand: `python manage.py generate_monthly_challans --month 2026-11`
